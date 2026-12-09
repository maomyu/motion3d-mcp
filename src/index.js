#!/usr/bin/env node
/**
 * Motion3D Official MCP (Model Context Protocol) Server
 * ----------------------------------------------------------------------------
 * Live dynamic bridge to Motion3D (https://motion3d.dev) — Taxonomy v2.1 (5+1):
 *  - search_motion3d_works     Search live 3D websites, sections, components & shaders (WebGPU/TSL + WebGL2)
 *  - search_motion3d_skills    Search live Visual Video Agent Skills
 *  - get_motion3d_asset_detail Inspect v2.1 taxonomy, tech stack, renderer, palettes & entitlement
 *  - install_motion3d_asset    Install free or authorized Pro ZIP to local dir
 *  - list_motion3d_tools       List all 11 zero-login browser-local Motion3D 3D tools
 *  - get_shadcn_tsl_block      List or fetch live @motion3d Shadcn Registry & WebGPU/TSL React TSX blocks
 *  - get_camera_previs_script  Search 18 cinema camera presets or fetch runnable ComfyUI Three.js r180+ scripts
 *
 * Every call queries the live Motion3D catalog & registry APIs (zero hardcoded asset lists),
 * so newly released 3D blueprints, WebGPU/TSL blocks, and Video Skills are immediately
 * discoverable and installable without updating this package.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { Motion3DClient, Motion3DApiError, PKG_VERSION } from "./client.js";
import { rankSearchCandidates } from "./search.js";
import {
  RENDERERS,
  SKILL_GROUP_META,
  WEB_PILLARS,
  SKILL_GROUPS,
  computeWorkPillarCounts,
  deriveSkillV2Fields,
  deriveWorkV2Fields,
  filterSkills,
  filterWorks,
  formatSkillDetail,
  formatWorkDetail,
} from "./taxonomy.js";
import {
  SHADCN_BLOCK_FILTERS,
  TOOL_SUITES,
  fetchShadcnTslBlock,
  listMotion3DTools,
} from "./tools-registry.js";
import {
  PREVIS_EASINGS,
  PREVIS_FORMATS,
  PREVIS_GROUPS,
  PREVIS_PASSES,
  getCameraPrevisScript,
} from "./previs-scripts.js";
import { extractZipToDir } from "./zip.js";

const client = new Motion3DClient();

function withMcpUtm(rawUrl, campaign = "browse") {
  if (!rawUrl || String(rawUrl).includes("utm_source=")) return rawUrl;
  const sep = String(rawUrl).includes("?") ? "&" : "?";
  return `${rawUrl}${sep}utm_source=mcp&utm_medium=mcp_tool&utm_campaign=${encodeURIComponent(campaign)}`;
}

function formatErrorResult(err, context = {}) {
  if (err instanceof Motion3DApiError) {
    const p = err.payload || {};
    const lines = [];
    if (err.code === "INVALID_API_KEY") {
      lines.push("Authentication failed (INVALID_API_KEY).");
      lines.push(err.message);
      lines.push(`Generate or rotate your personal API Token: ${withMcpUtm(`${client.baseUrl}/`, "auth_retry")} (Sign in → Account → API Token)`);
    } else if (err.code === "AUTH_REQUIRED" || err.code === "MEMBERSHIP_REQUIRED" || err.code === "UPGRADE_OR_BUY") {
      lines.push(`Access requires authorization (${err.code}).`);
      lines.push(err.message);
      if (p.asset_url) lines.push(`Asset preview: ${withMcpUtm(p.asset_url, "pro_gate")}`);
      lines.push(`Pricing & plans: ${withMcpUtm(p.upgrade_url || `${client.baseUrl}/plans/`, "pro_gate")}`);
      lines.push(`How to authenticate: Sign in at ${withMcpUtm(`${client.baseUrl}/`, "pro_gate")} → Account → API Token → set MOTION3D_API_KEY=m3d_... in your MCP config.`);
    } else if (err.code === "QUOTA_EXCEEDED") {
      lines.push("Daily/period quota reached (QUOTA_EXCEEDED).");
      lines.push(err.message);
      if (p.quota) {
        lines.push(`Current quota: ${JSON.stringify(p.quota)}`);
      }
      lines.push(`Manage membership: ${withMcpUtm(p.upgrade_url || `${client.baseUrl}/plans/`, "quota_gate")}`);
    } else {
      lines.push(`Error (${err.code}): ${err.message}`);
    }
    return {
      isError: true,
      content: [{ type: "text", text: lines.join("\n") }],
    };
  }
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: `Unexpected error${context.action ? ` during ${context.action}` : ""}: ${err?.message || String(err)}`,
      },
    ],
  };
}

async function resolveAssetType(slug, requestedType = "auto") {
  if (requestedType === "work" || requestedType === "skill") {
    return requestedType;
  }
  const cat = await client.getCatalog();
  if ((cat.skills || []).some((s) => s.slug === slug)) return "skill";
  if ((cat.items || []).some((w) => w.slug === slug)) return "work";
  return null;
}

const server = new McpServer({
  name: "motion3d-mcp",
  version: PKG_VERSION,
});

/* ---------------- Tool 1: search_motion3d_works ---------------- */
server.tool(
  "search_motion3d_works",
  "Search Motion3D's live Taxonomy v2.1 catalog of original 3D websites, drop-in sections, interactive components, and WebGPU/TSL & WebGL2/GLSL shaders (Three.js, WebGPU, TSL, WebGL2, GSAP) by keyword, pillar, 15 subcategories, 8 business industries, 9 capabilities (incl. webgpu-tsl, soft-body-cloth, gaussian-splatting), renderer (webgpu-tsl | webgl2), theme, delivery channel, difficulty, or tier. Transparently maps legacy v1 category/industry/interaction aliases.",
  {
    query: z.string().optional().describe("Free-text search across title, description, tags, capabilities, renderer, and tech stack (EN or ZH)"),
    pillar: z
      .enum(WEB_PILLARS)
      .optional()
      .describe("Optional Taxonomy v2.1 web pillar: websites, sections, components, or scenes-shaders"),
    category: z
      .string()
      .optional()
      .describe(
        "Optional web subcategory: full-website, ecommerce-store, portfolio-studio, scroll-film, hero-section, scroll-section, product-stage, interactive-footer, 3d-ui, micro-interaction, navigation-layout, data-hud, 3d-scene, webgl-shader, ambient-background (legacy aliases hero-landing, interactive-ui auto-mapped)"
      ),
    industry: z
      .string()
      .optional()
      .describe(
        "Optional business industry: ai-tech, saas-fintech, ecommerce-dtc, luxury-fashion, studio-portfolio, architecture-travel, automotive-hardware, culture-food-media (legacy aliases tech-ai, fintech-saas, ecommerce, architecture, editorial, creative-ui auto-mapped)"
      ),
    capability: z
      .string()
      .optional()
      .describe(
        "Optional capability: 3d-object, scroll-choreography, cursor-physics, configurator-cart, live-controller, audio-reactive, webgpu-tsl, soft-body-cloth, gaussian-splatting (legacy aliases like 3d-scene, scroll-story, shop-cart, glsl-shader, webgpu, cloth, 3dgs auto-mapped)"
      ),
    interaction: z
      .string()
      .optional()
      .describe("Legacy alias for capability (e.g. 3d-scene, scroll-story, cursor-physics, shop-cart, glsl-shader); automatically normalized"),
    renderer: z
      .enum(RENDERERS)
      .optional()
      .describe("Optional graphics renderer filter: webgpu-tsl or webgl2"),
    theme: z
      .string()
      .optional()
      .describe("Optional visual theme: dark, light, editorial-color (legacy alias: color)"),
    delivery: z
      .string()
      .optional()
      .describe("Optional delivery/license channel: free-mit, pro, single-buy, mcp, shadcn"),
    difficulty: z
      .string()
      .optional()
      .describe("Optional complexity tier: beginner, intermediate, advanced (legacy aliases: starter, standard, pro)"),
    tier: z.enum(["all", "free", "featured", "standard"]).optional().default("all").describe("Filter by access tier (default: all)"),
    limit: z.number().int().min(1).max(50).optional().default(12).describe("Maximum results to return (default: 12)"),
  },
  async ({ query, pillar, category, industry, capability, interaction, renderer, theme, delivery, difficulty, tier, limit }) => {
    try {
      const cat = await client.getCatalog();
      const allItems = Array.isArray(cat.items) ? cat.items : [];

      const {
        items: preFiltered,
        appliedFilters,
        aliasMappings,
      } = filterWorks(allItems, {
        pillar,
        category,
        industry,
        capability,
        interaction,
        renderer,
        theme,
        delivery,
        difficulty,
        tier,
      });

      const { items: filtered, mode: searchMode } = rankSearchCandidates(
        preFiltered,
        query,
        (it) => [it.slug, it.title_en, it.title_zh, it.one_liner_en, it.one_liner_zh],
        (it) => {
          const d = deriveWorkV2Fields(it);
          return [
            d.pillar,
            d.pillar_en,
            d.pillar_zh,
            d.category,
            it.category_en,
            it.category_zh,
            it.legacy_category,
            d.industry,
            it.industry_key,
            it.industry_en,
            it.industry_zh,
            it.industry_group_en,
            it.industry_group_zh,
            d.renderer,
            d.theme,
            d.difficulty,
            ...d.capabilities,
            ...d.delivery,
            ...(it.tags || []),
            ...(it.tech_stack || []),
            ...(it.interactions || []),
          ];
        }
      );

      const origin = client.baseUrl;
      const results = filtered.slice(0, limit).map((it) => {
        const d = deriveWorkV2Fields(it);
        return {
          slug: it.slug,
          type: "work",
          title_en: it.title_en,
          title_zh: it.title_zh,
          tier: it.tier,
          is_free: it.tier === "free",
          pillar: d.pillar,
          pillar_en: d.pillar_en,
          pillar_zh: d.pillar_zh,
          pillar_url: withMcpUtm(`${origin}${d.pillar_route}`, "search_works"),
          category: d.category,
          category_en: it.category_en,
          category_zh: it.category_zh,
          industry: d.industry || it.industry_key || it.industry_en,
          industry_en: it.industry_group_en || it.industry_en,
          industry_zh: it.industry_group_zh || it.industry_zh,
          renderer: d.renderer,
          theme: d.theme,
          capabilities: d.capabilities,
          interactions: it.interactions || [],
          delivery: d.delivery,
          difficulty: d.difficulty,
          has_controller: d.has_controller,
          tech_stack: it.tech_stack || [],
          one_liner_en: it.one_liner_en,
          one_liner_zh: it.one_liner_zh,
          price_usd: it.tier === "free" ? 0 : it.pricing?.usd,
          price_cny: it.tier === "free" ? 0 : it.pricing?.cny,
          page_url: withMcpUtm(`${origin}/works/${it.slug}/`, "search_works"),
          live_preview_url: withMcpUtm(`${origin}${it.live_demo_url || `/preview/${it.slug}/`}`, "search_works"),
        };
      });

      const websitesCount = allItems.filter((x) => deriveWorkV2Fields(x).pillar === "websites").length;
      const freeWorks = allItems.filter((x) => x.tier === "free");
      const freeSampleSlugs = freeWorks.slice(0, 6).map((x) => x.slug).join(", ");
      const zeroResultHint =
        filtered.length === 0
          ? appliedFilters.pillar === "websites" && appliedFilters.tier === "free"
            ? `No free multi-section 3D websites matched in this catalog slice. Browse all ${freeWorks.length} permanently free MIT 3D works across pillars${freeSampleSlugs ? ` (e.g. ${freeSampleSlugs})` : ""}, omit tier='free' to browse all ${websitesCount} Pro 3D websites, or call get_shadcn_tsl_block to inspect all 26 free MIT @motion3d Shadcn & WebGPU/TSL blocks.`
            : "No works matched all filters. Try removing one filter (e.g. pillar, renderer, tier, or theme) or using broader keywords."
          : undefined;

      const payload = {
        schema_version: cat.schema_version || 2,
        catalog_live_total: allItems.length,
        free_works_count: allItems.filter((x) => x.tier === "free").length,
        pillar_counts: computeWorkPillarCounts(allItems),
        applied_filters: appliedFilters,
        ...(Object.keys(aliasMappings).length > 0 ? { alias_mappings: aliasMappings } : {}),
        search_mode: searchMode,
        matched_count: filtered.length,
        returned_count: results.length,
        authenticated: Boolean(cat.authenticated),
        plan: cat.plan || "guest",
        ...(zeroResultHint ? { hint: zeroResultHint } : {}),
        works: results,
      };
      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
      };
    } catch (err) {
      return formatErrorResult(err, { action: "search_motion3d_works" });
    }
  }
);

/* ---------------- Tool 2: search_motion3d_skills ---------------- */
server.tool(
  "search_motion3d_skills",
  "Search Motion3D's live catalog of original Visual Video Agent Skills (pillar: video-skills, skill_domain: video — SKILL.md + shot grammar + 3 palettes + local 1080p MP4 FFmpeg renderer) by skill_group, category, difficulty, keyword, access tier, delivery, or aspect ratio.",
  {
    query: z.string().optional().describe("Free-text search across skill name, tagline, tags, skill_group, and category (EN or ZH)"),
    skill_group: z
      .enum(SKILL_GROUPS)
      .optional()
      .describe("Optional skill group: commercial (launch-film, ui-demo, brand-ident, social-short) or editorial-craft (explainer, motion-craft, shot-pack)"),
    category: z.string().optional().describe("Optional category slug: launch-film, ui-demo, brand-ident, social-short, explainer, motion-craft, shot-pack"),
    access: z.enum(["all", "free", "pro"]).optional().default("all").describe("Filter by access level: all, free, or pro (default: all)"),
    aspect_ratio: z.string().optional().describe("Optional aspect ratio filter, e.g. 16:9, 9:16, 1:1"),
    difficulty: z
      .string()
      .optional()
      .describe("Optional complexity tier: beginner, intermediate, advanced (legacy aliases: starter, standard, pro)"),
    delivery: z
      .string()
      .optional()
      .describe("Optional delivery channel: free-mit, pro, mcp, npx-skills"),
    limit: z.number().int().min(1).max(500).optional().default(15).describe("Maximum results to return (default: 15)"),
  },
  async ({ query, skill_group, category, access, aspect_ratio, difficulty, delivery, limit }) => {
    try {
      const data = await client.getSkillsCatalog();
      const allSkills = Array.isArray(data.skills) ? data.skills : [];

      const {
        skills: preFiltered,
        appliedFilters,
        aliasMappings,
      } = filterSkills(allSkills, {
        skill_group,
        category,
        access,
        aspect_ratio,
        difficulty,
        delivery,
      });

      const { items: filtered, mode: searchMode } = rankSearchCandidates(
        preFiltered,
        query,
        (sk) => [sk.slug, sk.name_en, sk.name_zh, sk.tagline_en, sk.tagline_zh],
        (sk) => {
          const d = deriveSkillV2Fields(sk);
          return [
            d.pillar,
            d.skill_domain,
            d.skill_group,
            d.skill_group_en,
            d.skill_group_zh,
            d.difficulty,
            ...d.delivery,
            sk.category,
            sk.category_en,
            sk.category_zh,
            sk.aspect_ratio,
            ...(sk.tags || []),
            ...(sk.compatible_agents || []),
            ...(sk.render_engines || []),
          ];
        }
      );

      const origin = client.baseUrl;
      const results = filtered.slice(0, limit).map((sk) => {
        const d = deriveSkillV2Fields(sk);
        const isFree = sk.access_level === "free" || sk.tier === "free";
        return {
          slug: sk.slug,
          type: "skill",
          pillar: d.pillar,
          pillar_url: withMcpUtm(`${origin}${d.pillar_route}`, "search_skills"),
          skill_domain: d.skill_domain,
          skill_group: d.skill_group,
          skill_group_en: d.skill_group_en,
          skill_group_zh: d.skill_group_zh,
          name_en: sk.name_en,
          name_zh: sk.name_zh,
          access_level: isFree ? "free" : "pro",
          is_free: isFree,
          category: sk.category,
          category_en: sk.category_en,
          category_zh: sk.category_zh,
          difficulty: d.difficulty,
          delivery: d.delivery,
          aspect_ratio: sk.aspect_ratio || "16:9",
          resolution: sk.resolution || "1920x1080",
          duration_s: sk.default_duration_s || 16,
          fps: sk.fps || 30,
          tagline_en: sk.tagline_en,
          tagline_zh: sk.tagline_zh,
          page_url: withMcpUtm(`${origin}/skills/${sk.slug}/`, "search_skills"),
        };
      });

      const zeroSkillHint =
        filtered.length === 0
          ? "No Video Skills matched all filters. Try relaxing aspect_ratio, skill_group, or access='free', or search with shorter keywords (EN or ZH)."
          : undefined;

      const payload = {
        schema_version: data.schema_version || 2,
        pillar: "video-skills",
        skill_domain: "video",
        catalog_live_total: allSkills.length,
        free_skills_count:
          data.counts?.skills_free ??
          data.counts?.free ??
          allSkills.filter((s) => s.access_level === "free" || s.tier === "free").length,
        skill_groups: data.groups || Object.values(SKILL_GROUP_META),
        categories: data.categories || data.skill_categories || [],
        applied_filters: appliedFilters,
        ...(Object.keys(aliasMappings).length > 0 ? { alias_mappings: aliasMappings } : {}),
        search_mode: searchMode,
        matched_count: filtered.length,
        returned_count: results.length,
        authenticated: Boolean(data.authenticated),
        plan: data.plan || "guest",
        ...(zeroSkillHint ? { hint: zeroSkillHint } : {}),
        skills: results,
      };
      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
      };
    } catch (err) {
      return formatErrorResult(err, { action: "search_motion3d_skills" });
    }
  }
);

/* ---------------- Tool 3: get_motion3d_asset_detail ---------------- */
server.tool(
  "get_motion3d_asset_detail",
  "Get detailed Taxonomy v2.1 specifications for a single Motion3D 3D web blueprint or Visual Video Agent Skill, including pillar, category, industry, renderer, capabilities, delivery channels, difficulty, tech stack, color palettes, file list, canonical URLs, and current entitlement.",
  {
    slug: z.string().min(1).describe("Asset slug (from search_motion3d_works or search_motion3d_skills)"),
    type: z.enum(["auto", "work", "skill"]).optional().default("auto").describe("Asset type: auto, work, or skill (default: auto)"),
  },
  async ({ slug, type }) => {
    try {
      const resolved = await resolveAssetType(slug, type);
      if (!resolved) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Asset "${slug}" was not found in Motion3D's live catalog. Call search_motion3d_works or search_motion3d_skills to find valid slugs.`,
            },
          ],
        };
      }

      const origin = client.baseUrl;
      if (resolved === "skill") {
        const d = await client.getSkillDetail(slug);
        const out = formatSkillDetail(d, origin, withMcpUtm);
        return { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] };
      }

      const d = await client.getWorkDetail(slug);
      const out = formatWorkDetail(d, origin, withMcpUtm);
      return { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] };
    } catch (err) {
      return formatErrorResult(err, { action: "get_motion3d_asset_detail" });
    }
  }
);

function buildInstallGuidance(resolved, slug, extracted) {
  const relPaths = new Set((extracted.files || []).map((f) => f.path));
  const rootDir = extracted.rootDir;

  if (resolved === "skill") {
    const hasNodeRenderer = relPaths.has("scripts/render_video.mjs");
    const hasPyRenderer = relPaths.has("scripts/render_video.py");
    const templateRel = relPaths.has("references/starter-template.html")
      ? "references/starter-template.html"
      : "starter-template.html";
    const preferredRunner = hasNodeRenderer
      ? "node scripts/render_video.mjs"
      : "python3 scripts/render_video.py";
    const qaCmd = `${preferredRunner} ${templateRel} --config brand.json --qa-sheet out/qa_${slug}.png`;
    const mp4Cmd = `${preferredRunner} ${templateRel} --config brand.json --out out/${slug}.mp4`;

    const envHint = hasNodeRenderer
      ? `Check local render prerequisites first (${preferredRunner} --check-env; works on Node 22+ with local Chrome + FFmpeg, or fallback to python3 scripts/render_video.py).`
      : `Check local render prerequisites first (python3 scripts/render_video.py --check-env if supported; requires Python Playwright + Chromium/Chrome + FFmpeg).`;

    const nextSteps = [
      `Read ${path.join(rootDir, "SKILL.md")}, references/shot-grammar.md, and references/design-tokens.json to inspect the CONFIG override contract and built-in palettes.`,
      `Create a brand.json override file (brand name, copy, metrics, palette) to rebrand cleanly without editing HTML rendering math — or customize ${templateRel} directly for deeper edits.`,
      envHint,
      `Generate a fast (~3s) 3x2 visual QA contact sheet and inspect framing/text before full export: ${qaCmd}`,
      `Render the deterministic 1080p MP4 locally: ${mp4Cmd}`,
    ];

    const quickCommands = {
      check_env: `cd "${rootDir}" && ${preferredRunner} --check-env`,
      qa_sheet: `cd "${rootDir}" && ${qaCmd}`,
      render_mp4: `cd "${rootDir}" && ${mp4Cmd}`,
      ...(hasNodeRenderer && hasPyRenderer
        ? {
            python_fallback: `cd "${rootDir}" && python3 scripts/render_video.py ${templateRel} --config brand.json --out out/${slug}.mp4`,
          }
        : {}),
    };

    return { nextSteps, quickCommands };
  }

  const guideFiles = ["PROMPT-EN.txt", "GUIDE-ZH.md"].filter((f) => relPaths.has(f));
  const guideLabel = guideFiles.length > 0 ? guideFiles.join(" / ") : "PROMPT-EN.txt / GUIDE-ZH.md";
  const nextSteps = [
    `Preview at 60fps over local HTTP (ES modules & GLSL shaders require HTTP, not file://): npx serve "${rootDir}"`,
    `Read ${guideLabel} inside ${rootDir} to customize copy, logo & color tokens while preserving the 3D/WebGL motion skeleton.`,
    `React / Next.js / Vue integration: copy "${rootDir}" into public/motion3d/${slug}/ and embed via a responsive <iframe src="/motion3d/${slug}/index.html" /> for zero bundler config, or port the Three.js/WebGL2 canvas into a client component ('use client' + useEffect with ResizeObserver & RAF cleanup on unmount).`,
  ];
  const quickCommands = {
    serve_local: `npx serve "${rootDir}"`,
    serve_python: `python3 -m http.server 8080 -d "${rootDir}"`,
  };
  return { nextSteps, quickCommands };
}

function expandUserPath(rawPath) {
  if (!rawPath) return "";
  const str = String(rawPath).trim();
  if (str === "~") return os.homedir();
  if (str.startsWith("~/") || str.startsWith("~\\")) {
    return path.join(os.homedir(), str.slice(2));
  }
  return str;
}

function isWritableBaseDir(dirPath) {
  try {
    fs.accessSync(dirPath, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function resolveInstallTargetDir(targetDir, resolved, slug) {
  const expanded = expandUserPath(targetDir);
  if (expanded) {
    return path.resolve(process.cwd(), expanded);
  }
  const defaultRel = resolved === "skill" ? path.join(".agents", "skills", slug) : `motion3d-${slug}`;
  const cwd = process.cwd();
  // macOS/Linux GUI apps (Cherry Studio, Claude Desktop, Chatbox) often spawn MCP with cwd="/"
  if (cwd === path.parse(cwd).root || !isWritableBaseDir(cwd)) {
    return path.join(os.homedir(), "motion3d-downloads", resolved === "skill" ? path.join("skills", slug) : `motion3d-${slug}`);
  }
  return path.resolve(cwd, defaultRel);
}

/* ---------------- Tool 4: install_motion3d_asset ---------------- */
server.tool(
  "install_motion3d_asset",
  "Download and extract a Motion3D Visual Video Agent Skill (SKILL.md + references + render_video.mjs / render_video.py) or 3D Interactive Web Blueprint source package into a local directory. All permanently free MIT assets work anonymously without an API Token; Pro assets require MOTION3D_API_KEY and enforce member daily quotas.",
  {
    slug: z.string().min(1).describe("Asset slug to install"),
    type: z.enum(["auto", "work", "skill"]).optional().default("auto").describe("Asset type: auto, work, or skill (default: auto)"),
    target_dir: z
      .string()
      .optional()
      .describe("Destination directory path. Defaults to .agents/skills/<slug> for skills or ./motion3d-<slug> for 3D works."),
    overwrite: z.boolean().optional().default(false).describe("Allow extracting into an existing non-empty directory (default: false)"),
  },
  async ({ slug, type, target_dir, overwrite }) => {
    try {
      const resolved = await resolveAssetType(slug, type);
      if (!resolved) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Asset "${slug}" was not found in Motion3D's live catalog. Run search_motion3d_works or search_motion3d_skills first.`,
            },
          ],
        };
      }

      const destAbs = resolveInstallTargetDir(target_dir, resolved, slug);

      if (!overwrite && fs.existsSync(destAbs)) {
        const existingEntries = fs.readdirSync(destAbs);
        if (existingEntries.length > 0) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `Target directory "${destAbs}" already exists and is not empty (${existingEntries.length} items). Pass overwrite: true or choose a different target_dir.`,
              },
            ],
          };
        }
      }

      // Authorize & get signed 120s ZIP download URL (works anonymously for all free assets; requires valid Bearer m3d_... for Pro assets)
      const manifest = await client.prepareInstall(resolved, slug);
      const zipBuffer = await client.downloadBuffer(manifest.download_url);
      const extracted = extractZipToDir(zipBuffer, destAbs, { stripTopFolder: true });

      const { nextSteps, quickCommands } = buildInstallGuidance(resolved, slug, extracted);

      const summary = {
        ok: true,
        installed: true,
        type: resolved,
        slug,
        name_en: manifest.name_en,
        name_zh: manifest.name_zh,
        is_free: manifest.is_free,
        access_reason: manifest.access_reason,
        installed_dir: extracted.rootDir,
        file_count: extracted.files.length,
        files: extracted.files.map((f) => f.path),
        quota: manifest.quota || null,
        asset_url: manifest.asset_url || withMcpUtm(`${client.baseUrl}/${resolved === "skill" ? "skills" : "works"}/${slug}/`, "install"),
        quick_commands: quickCommands,
        next_steps: nextSteps,
      };

      return {
        content: [{ type: "text", text: JSON.stringify(summary, null, 2) }],
      };
    } catch (err) {
      return formatErrorResult(err, { action: "install_motion3d_asset" });
    }
  }
);

/* ---------------- Tool 5: list_motion3d_tools ---------------- */
server.tool(
  "list_motion3d_tools",
  "List all 11 zero-login, 100% browser-local Motion3D free 3D tools — including 3D Camera Pre-vis Generator (Seedance / ComfyUI / Kling reference video + Linear Depth + Normal + ComfyUI r180+ scripts), 4K Cinema Recorder (WebCodecs VP9/H.264 + 4x/8x sub-frame motion blur), Neural Cloth & Soft-Body Hero Lab, 3DGS Bubble Portal Hero Builder, AI 3D to 1MB WebGPU Studio & GLB Compressor (with .bake radiosity), 3D Product Configurator Builder, Shopify 3D Embed Generator, 3D E-Commerce TCO Calculator, WebGL Hero Generator, 3D Showcase Mockup, and VFX Flipbook Generator. Zero API key required.",
  {
    suite: z
      .enum(TOOL_SUITES)
      .optional()
      .default("all")
      .describe("Optional tool suite filter: all (11 tools), ecommerce (4 tools), or webgpu-vfx (7 tools). Default: all"),
  },
  async ({ suite }) => {
    try {
      const payload = listMotion3DTools({
        suite,
        origin: client.baseUrl,
        withUtm: withMcpUtm,
      });
      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
      };
    } catch (err) {
      return formatErrorResult(err, { action: "list_motion3d_tools" });
    }
  }
);

/* ---------------- Tool 6: get_shadcn_tsl_block ---------------- */
server.tool(
  "get_shadcn_tsl_block",
  "List live @motion3d Shadcn Registry blocks (26 free MIT blocks including 14 WebGPU + TSL studio blocks: XeGTAO, 8-Pass Bloom, Softbox Shadow, Newton SSR, TAAU 0.5x, Motion Blur, Strand Physics, Reaction-Diffusion) from /r/registry.json, or fetch a specific block's exact `npx shadcn@latest add @motion3d/<name>` CLI command, tech stack, WebGPU/WebGL2 fallback notes, and full drop-in React TSX component source from /r/<name>.json. Zero API key required.",
  {
    name: z
      .string()
      .optional()
      .describe("Optional block slug (e.g. 'dither-tide' or '@motion3d/tsl-neural-cloth'). Omit to list all live blocks from /r/registry.json."),
    filter: z
      .enum(SHADCN_BLOCK_FILTERS)
      .optional()
      .default("all")
      .describe("Optional block filter when listing: all, tsl (WebGPU + TSL blocks), or works (3D web work blocks). Default: all"),
    include_code: z
      .boolean()
      .optional()
      .describe("Include full React TSX component source code. Defaults to false when listing all blocks, and true when fetching a specific 'name'."),
  },
  async ({ name, filter, include_code }) => {
    try {
      const res = await fetchShadcnTslBlock({
        client,
        name,
        filter,
        include_code,
        origin: client.baseUrl,
        withUtm: withMcpUtm,
      });
      if (res.isError) {
        return {
          isError: true,
          content: [{ type: "text", text: res.text }],
        };
      }
      return {
        content: [{ type: "text", text: JSON.stringify(res.payload, null, 2) }],
      };
    } catch (err) {
      return formatErrorResult(err, { action: "get_shadcn_tsl_block" });
    }
  }
);

/* ---------------- Tool 7: get_camera_previs_script ---------------- */
server.tool(
  "get_camera_previs_script",
  "Search Motion3D's 18 collision-free cinema camera pre-vis trajectories (Low Drone Fly-Through, Over-the-Shoulder Reveal, Product 360° Macro, Hitchcock Dolly Zoom, FPV Dive, One-Take Oner, etc.) or generate a runnable ComfyUI-compatible pure Three.js r180+ camera script with anti-bleed Clean Clay, Linear Depth, or View Normal overrideMaterial passes plus Seedance / Kling prompt templates. Zero API key required.",
  {
    preset: z
      .string()
      .optional()
      .describe("Optional camera preset id (e.g. 'low-drone-flythrough', 'shoulder-reveal', 'product-360-macro', 'hitchcock-dolly-zoom', 'fpv-dive-pullup'). Omit to search/list all 18 presets."),
    query: z
      .string()
      .optional()
      .describe("Optional search keyword (EN or ZH, e.g. 'drone', 'hitchcock', 'product', 'shoulder', 'fpv', '穿楼') when listing presets."),
    group: z
      .enum(PREVIS_GROUPS)
      .optional()
      .default("all")
      .describe("Optional preset category: all, aerial, product, narrative, or optical."),
    scene: z
      .string()
      .optional()
      .default("shibuya-crossing")
      .describe("Graybox scene calibration: shibuya-crossing, ecommerce-plinth, minimal-studio, or canyon-monolith."),
    pass: z
      .enum(PREVIS_PASSES)
      .optional()
      .default("clay")
      .describe("Anti-bleed render channel: clay (recommended default), depth (linear ControlNet depth), normal (view/world normal), or wireframe (spatial grid)."),
    duration: z.number().min(2).max(20).optional().default(8).describe("Shot duration in seconds (5, 8, or 11 recommended)."),
    fps: z.number().int().optional().default(24).describe("Frame rate: 24 or 30 fps (default: 24)."),
    focal_mm: z.number().min(14).max(135).optional().describe("Optional 35mm focal length override (defaults to the preset's cinematic lens: 24/35/50/85mm)."),
    easing: z.enum(PREVIS_EASINGS).optional().default("cinema-smooth").describe("Motion easing rhythm."),
    aspect: z.enum(["16:9", "1080p", "9:16", "1:1"]).optional().default("16:9").describe("Output aspect preset: 16:9 (1280x720), 1080p, 9:16, or 1:1."),
    format: z.enum(PREVIS_FORMATS).optional().default("comfyui-node").describe("Output script format: comfyui-node (paste-ready JS with zero top-level export) or esm (ES module export)."),
    normal_space: z.enum(["view", "world"]).optional().default("view").describe("Normal map coordinate space: view (ControlNet default) or world."),
  },
  async ({ preset, query, group, scene, pass, duration, fps, focal_mm, easing, aspect, format, normal_space }) => {
    try {
      const res = getCameraPrevisScript({
        preset,
        query,
        group,
        scene,
        pass,
        duration,
        fps,
        focal_mm,
        easing,
        aspect,
        format,
        normal_space,
        origin: client.baseUrl,
        withUtm: withMcpUtm,
      });
      if (res.isError) {
        return { isError: true, content: [{ type: "text", text: res.text }] };
      }
      return { content: [{ type: "text", text: JSON.stringify(res.payload, null, 2) }] };
    } catch (err) {
      return formatErrorResult(err, { action: "get_camera_previs_script" });
    }
  }
);

/* ---------------- Beginner-First MCP Prompts (3 Slash-Menu Guides) ---------------- */

server.prompt(
  "quickstart_demo",
  "First-time Motion3D 60-second visual tour — lets a new user pick 1 of 3 flagship free MIT visual demos (3D crystal hero, 3D hardware cutaway film, or 3D voxel galaxy reel) and immediately see real output with zero API key.",
  {
    language: z
      .enum(["zh", "en"])
      .optional()
      .describe("Preferred response language: zh (Chinese) or en (English). Auto-matches the user if omitted."),
  },
  ({ language }) => {
    const langHint =
      language === "zh"
        ? "Reply in friendly, jargon-free Simplified Chinese."
        : language === "en"
          ? "Reply in friendly, jargon-free English."
          : "Match the user's language (default to Simplified Chinese if the user writes in Chinese, otherwise English) and avoid technical jargon.";

    return {
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `I just connected Motion3D MCP and want to see a real visual result within 60 seconds (free MIT only, zero API key). ${langHint}`,
              "",
              "Please guide me step by step:",
              "1. Do NOT dump a long technical catalog. Offer our 3 most visually jaw-dropping free MIT experiences I can pick by replying 1, 2, or 3:",
              "   - Option 1 (30s · 3D Website Hero): Abyssal 60fps Three.js 3D crystal hero with live point-cloud sphere (`stratum-echo`) installed into `./motion3d-demo` with a local HTTP preview command (remind me NOT to double-click `index.html`).",
              "   - Option 2 (15s · 3D Hardware Cutaway Film): Aerospace-grade 16:9 3D exploded engine cutaway video (`turbine-cutaway-exploded-view`) — install and render a fast 6-frame storyboard `./out/demo_qa.png` first so I see the cinema-grade 3D framing before exporting 1080p MP4.",
              "   - Option 3 (15s · 3D Voxel Galaxy Film): Cinema-grade procedural 3D voxel terrain wave & particle galaxy reel (`voxel-terrain-galaxy-reel`) — install and render `./out/demo_qa.png` first (or mention `dither-tide` for React WebGL2 fluid / `vertical-velocity-sting` for 9:16 Reels/TikTok if I prefer those).",
              "2. Tell me I can also just reply with my own product name (e.g. 'NebulaGrid' or '星穹算力') and you will customize it for me right away.",
              "3. As soon as I pick an option, immediately call `install_motion3d_asset`, verify/render the preview, and show me how to view it visually.",
            ].join("\n"),
          },
        },
      ],
    };
  }
);

server.prompt(
  "build_3d_hero",
  "Build and locally preview a free MIT commercial 3D website hero customized for your product in ~1 minute.",
  {
    product_name: z.string().min(1).describe("Your product or brand name (e.g. NebulaGrid / 星穹算力)"),
    tagline: z.string().optional().describe("Optional short headline or value proposition"),
    target_dir: z.string().optional().describe("Local folder to install into (default: ./hero)"),
  },
  ({ product_name, tagline, target_dir }) => {
    const dir = target_dir?.trim() || "./hero";
    const tagLinePart = tagline?.trim() ? ` with tagline "${tagline.trim()}"` : "";
    return {
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Build a free commercial MIT 3D website hero for "${product_name}"${tagLinePart} using Motion3D MCP:`,
              `1. Search free MIT 3D hero sections via \`search_motion3d_works(pillar="sections", tier="free")\` (default to \`stratum-echo\` if dark tech fits, or let me know if a free WebGL shader fits better).`,
              `2. Install it into \`${dir}\` using \`install_motion3d_asset\`.`,
              `3. Customize the page title, brand name, headline, and CTA copy for "${product_name}" while preserving the 3D WebGL scene and responsive mobile layout.`,
              `4. Verify locally with zero console errors and NO lingering background server processes.`,
              `5. Show me clearly what was changed and give me the exact 1-line command (\`npx serve "${dir}"\`) to open and see the live 60fps 3D effect in my browser (explicitly remind me not to double-click \`index.html\`).`,
            ].join("\n"),
          },
        },
      ],
    };
  }
);

server.prompt(
  "make_launch_video",
  "Generate a fast 6-frame storyboard preview and optional 1080p MP4 launch video for your product using a free MIT Motion3D Video Skill.",
  {
    product_name: z.string().min(1).describe("Your product or app name (e.g. LightYear / 光年笔记)"),
    aspect_ratio: z.enum(["16:9", "9:16"]).optional().describe("Video format: 16:9 (widescreen launch) or 9:16 (Reels/TikTok/Shorts). Default: 16:9"),
    target_dir: z.string().optional().describe("Local folder for the video skill (default: ./motion3d-video)"),
  },
  ({ product_name, aspect_ratio, target_dir }) => {
    const ratio = aspect_ratio || "16:9";
    const dir = target_dir?.trim() || "./motion3d-video";
    const suggestedSlug = ratio === "9:16" ? "vertical-velocity-sting" : "code-diff-devtool-launch";
    return {
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Create a free MIT ${ratio} product launch video for "${product_name}" using Motion3D MCP:`,
              `1. Find the best free MIT ${ratio} video skill via \`search_motion3d_skills(aspect_ratio="${ratio}", access="free")\` (for example \`${suggestedSlug}\`).`,
              `2. Install it into \`${dir}\` using \`install_motion3d_asset\`.`,
              `3. Read \`SKILL.md\` and create a clean \`brand.json\` config override customized for "${product_name}" (prefer config overrides over rewriting template HTML).`,
              `4. Run \`node scripts/render_video.mjs --check-env\` first to verify Chrome & FFmpeg.`,
              `5. Render a fast (~5s) 6-frame visual QA sheet at \`./out/qa.png\` FIRST so I can inspect the framing immediately. Show me \`./out/qa.png\` and ask if I want to proceed with the full 1080p MP4 export (mention that local MP4 exports are silent visual masters by default for adding platform music).`,
            ].join("\n"),
          },
        },
      ],
    };
  }
);

/* ---------------- Friendly TTY Onboarding & CLI --check ---------------- */

async function runCliCheck() {
  const statsUrl = `${client.baseUrl}/stats.json`;
  let stats = null;
  let reachErr = null;
  try {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 5000);
    const res = await fetch(statsUrl, {
      headers: { Accept: "application/json", "User-Agent": `motion3d-mcp/${PKG_VERSION}` },
      signal: ac.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      stats = await res.json();
    } else {
      reachErr = `HTTP ${res.status}`;
    }
  } catch (err) {
    reachErr = err?.name === "AbortError" ? "Request timed out (5s)" : err?.message || String(err);
  }

  const allTotal = stats?.all_total ?? 417;
  const freeTotal = stats?.free_total ?? 53;
  const worksFree = stats?.works_free ?? 12;
  const skillsFree = stats?.skills_free ?? 41;
  const shadcnTotal = stats?.shadcn_blocks_total ?? 26;
  const toolsTotal = stats?.tools_total ?? 11;
  const agentSkillsTotal = stats?.agent_skills_total ?? 8;

  const lines = [
    "",
    `  Motion3D MCP Server v${PKG_VERSION} (Motion3D v3.2 · 7 MCP Tools)`,
    "  ────────────────────────────────────────────────────────────────────",
    stats
      ? `  [OK] Connected to ${client.baseUrl}`
      : `  [!] Could not reach ${statsUrl} (${reachErr}) — check your network if offline`,
    `  Catalog:  ${allTotal} live assets · ${freeTotal} Free MIT (${worksFree} 3D Web + ${skillsFree} Video Skills) + ${shadcnTotal} @motion3d Shadcn Blocks + ${toolsTotal} Browser Tools + ${agentSkillsTotal} MIT Design Skills`,
    `  Auth:     ${client.hasApiKey ? "MOTION3D_API_KEY configured (Pro unlocked)" : `Anonymous free tier (zero API key needed for all ${freeTotal} free MIT assets, ${shadcnTotal} Shadcn blocks, ${toolsTotal} tools & ${agentSkillsTotal} MIT design skills)`}`,
    `  Tools:    search_motion3d_works · search_motion3d_skills · get_motion3d_asset_detail · install_motion3d_asset · list_motion3d_tools · get_shadcn_tsl_block · get_camera_previs_script`,
    `  Prompts:  quickstart_demo · build_3d_hero · make_launch_video`,
    "",
    "  [!] MCP servers run automatically inside your AI app — no need to keep this terminal open.",
    "  [!] MCP 服务由 AI 客户端在后台自动启动，不需要手动在终端常驻运行。",
    "",
    "  Next Step 1 — Connect to your AI tool (Zero API Key):",
    "    • Claude Code:   claude mcp add motion3d -- npx -y motion3d-mcp",
    '    • Cursor / Cherry Studio / Trae / Antigravity (Settings -> MCP -> Add JSON):',
    '        { "mcpServers": { "motion3d": { "command": "npx", "args": ["-y", "motion3d-mcp"] } } }',
    "    • ChatGPT Web (Remote HTTP): https://mcp.motion3d.dev/mcp",
    "",
    "  Next Step 2 — See your first 3D / Video result in 60 seconds:",
    '    Type /motion3d:quickstart_demo   OR paste this into your AI chat:',
    '    • 中文: 「用 motion3d 给我演示一个免费 3D 官网首屏，装到 ./hero 并告诉我怎么本地预览」',
    '    • EN:   "Use motion3d to install a free 3D hero into ./hero and show me how to preview it locally."',
    "",
    "  Docs: https://motion3d.dev/mcp/  |  中文指南: https://github.com/maomyu/motion3d-mcp/blob/main/README.zh-CN.md",
    "",
  ];
  console.log(lines.join("\n"));
  return stats ? 0 : 1;
}

function printCliHelp() {
  console.log(
    [
      `motion3d-mcp v${PKG_VERSION} — Official Motion3D MCP Server (7 tools + 3 guided prompts)`,
      "",
      "Usage:",
      "  npx -y motion3d-mcp --check     Check connectivity & print beginner setup guide",
      "  npx -y motion3d-mcp --stdio     Force stdio MCP transport (used automatically by AI hosts)",
      "  npx -y motion3d-mcp --version   Print version",
      "  npx -y motion3d-mcp --help      Show this help",
      "",
      "Note: When run interactively in a terminal without flags, prints the setup & connectivity check instead of hanging.",
    ].join("\n")
  );
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--version") || argv.includes("-v")) {
    console.log(`motion3d-mcp v${PKG_VERSION}`);
    return;
  }
  if (argv.includes("--help") || argv.includes("-h")) {
    printCliHelp();
    return;
  }
  if (argv.includes("--check") || argv.includes("doctor")) {
    const code = await runCliCheck();
    process.exit(code);
  }
  if (process.stdin.isTTY && !argv.includes("--stdio")) {
    await runCliCheck();
    return;
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("[motion3d-mcp] Fatal startup error:", err);
  process.exit(1);
});
