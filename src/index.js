#!/usr/bin/env node
/**
 * Motion3D Official MCP (Model Context Protocol) Server
 * ----------------------------------------------------------------------------
 * Live dynamic bridge to Motion3D (https://motion3d.dev) — Taxonomy v2 (5+1):
 *  - search_motion3d_works     Search live 3D websites, sections, components & shaders
 *  - search_motion3d_skills    Search live Visual Video Agent Skills
 *  - get_motion3d_asset_detail Inspect v2 taxonomy, tech stack, palettes & entitlement
 *  - install_motion3d_asset    Install free or authorized Pro ZIP to local dir
 *
 * Every call queries the live Motion3D catalog API (zero hardcoded asset lists),
 * so newly released 3D blueprints and Video Skills are immediately discoverable
 * and installable without updating this package.
 */

import fs from "node:fs";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { Motion3DClient, Motion3DApiError, PKG_VERSION } from "./client.js";
import { rankSearchCandidates } from "./search.js";
import {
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
  "Search Motion3D's live Taxonomy v2 catalog of original 3D websites, drop-in sections, interactive components, and WebGL2/GLSL shaders (Three.js, WebGL2, GSAP) by keyword, pillar, 15 subcategories, 8 business industries, 6 capabilities, theme, delivery channel, difficulty, or tier. Transparently maps legacy v1 category/industry/interaction aliases.",
  {
    query: z.string().optional().describe("Free-text search across title, description, tags, capabilities, and tech stack (EN or ZH)"),
    pillar: z
      .enum(WEB_PILLARS)
      .optional()
      .describe("Optional Taxonomy v2 web pillar: websites, sections, components, or scenes-shaders"),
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
        "Optional interaction capability: 3d-object, scroll-choreography, cursor-physics, configurator-cart, live-controller, audio-reactive (legacy aliases like 3d-scene, scroll-story, shop-cart, glsl-shader auto-mapped)"
      ),
    interaction: z
      .string()
      .optional()
      .describe("Legacy alias for capability (e.g. 3d-scene, scroll-story, cursor-physics, shop-cart, glsl-shader); automatically normalized"),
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
  async ({ query, pillar, category, industry, capability, interaction, theme, delivery, difficulty, tier, limit }) => {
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
    limit: z.number().int().min(1).max(300).optional().default(15).describe("Maximum results to return (default: 15)"),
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
  "Get detailed Taxonomy v2 specifications for a single Motion3D 3D web blueprint or Visual Video Agent Skill, including pillar, category, industry, capabilities, delivery channels, difficulty, tech stack, color palettes, file list, canonical URLs, and current entitlement.",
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

/* ---------------- Tool 4: install_motion3d_asset ---------------- */
server.tool(
  "install_motion3d_asset",
  "Download and extract a Motion3D Visual Video Agent Skill (SKILL.md + references + render_video.py) or 3D Interactive Web Blueprint source package into a local directory. All 35 free MIT assets (9 3D blueprints + 26 Video Skills) work anonymously without an API Token; Pro assets require MOTION3D_API_KEY and enforce member daily quotas.",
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

      const defaultRel = resolved === "skill" ? path.join(".agents", "skills", slug) : `motion3d-${slug}`;
      const destAbs = path.resolve(process.cwd(), target_dir || defaultRel);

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

      const nextSteps =
        resolved === "skill"
          ? [
              `Read ${path.join(extracted.rootDir, "SKILL.md")} and references/shot-grammar.md.`,
              `Customize references/starter-template.html with your brand copy and palette.`,
              `Render 1080p MP4 locally: python3 scripts/render_video.py references/starter-template.html --out ${slug}.mp4`,
            ]
          : [
              `Open ${path.join(extracted.rootDir, "index.html")} via a local static server to preview at 60fps.`,
              `Read PROMPT-EN.txt / GUIDE-ZH.md inside ${extracted.rootDir} to customize copy, logo & color tokens while preserving the 3D motion skeleton.`,
            ];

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

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("[motion3d-mcp] Fatal startup error:", err);
  process.exit(1);
});
