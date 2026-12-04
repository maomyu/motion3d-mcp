#!/usr/bin/env node
/**
 * Motion3D Official MCP (Model Context Protocol) Server
 * ----------------------------------------------------------------------------
 * Live dynamic bridge to Motion3D (https://motion3d.dev):
 *  - search_motion3d_works     Search live 3D interactive web blueprints
 *  - search_motion3d_skills    Search live Visual Video Agent Skills
 *  - get_motion3d_asset_detail Inspect tech stack, palettes & entitlement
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
import { Motion3DClient, Motion3DApiError } from "./client.js";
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

function normalizeQuery(str) {
  return String(str || "").trim().toLowerCase();
}

const SEARCH_STOP_WORDS = new Set([
  "a", "an", "the", "for", "with", "and", "or", "in", "on", "to", "of", "by", "at",
  "is", "are", "be", "as", "from", "into", "that", "this", "my", "our", "your",
  "want", "need", "build", "make", "create", "find", "show", "me", "please", "site", "website",
]);

const SEARCH_SYNONYMS = {
  streetwear: ["rainwear", "fashion", "apparel", "drop", "lookbook"],
  fashion: ["apparel", "rainwear", "lookbook", "runway"],
  storefront: ["store", "shop", "ecommerce", "commerce", "flagship", "drop"],
  ecommerce: ["storefront", "store", "shop", "commerce", "flagship"],
  shop: ["storefront", "store", "ecommerce", "cart"],
  saas: ["software", "dashboard", "app", "workspace", "analytics"],
  video: ["film", "reel", "promo", "launch", "sting", "explainer"],
  vertical: ["9:16", "reels", "shorts", "tiktok"],
  shader: ["glsl", "webgl", "webgl2", "fluid", "dither"],
  devtool: ["cli", "terminal", "code", "diff", "developer"],
  hardware: ["exploded", "xray", "x-ray", "acoustic", "mechanical", "keycap"],
};

function tokenizeQuery(query) {
  const q = normalizeQuery(query);
  if (!q) return [];
  const raw = q
    .split(/[\s,;/|()[\]{}]+/)
    .map((t) => t.replace(/^[-_.'"]+|[-_.'"]+$/g, ""))
    .filter(Boolean);
  if (raw.length <= 1) return raw;
  const meaningful = raw.filter((t) => !SEARCH_STOP_WORDS.has(t));
  return meaningful.length > 0 ? meaningful : raw;
}

function scoreSearch(primaryParts, secondaryParts, query) {
  const q = normalizeQuery(query);
  if (!q) return { matched: true, strict: true, score: 1 };
  const tokens = tokenizeQuery(q);
  if (tokens.length === 0) return { matched: true, strict: true, score: 1 };

  const primary = primaryParts.filter(Boolean).join(" ").toLowerCase();
  const fullHay = `${primary} ${secondaryParts.filter(Boolean).join(" ").toLowerCase()}`;

  let directHits = 0;
  let synonymHits = 0;
  let primaryHits = 0;

  for (const tok of tokens) {
    const stem = tok.length >= 4 && tok.endsWith("s") ? tok.slice(0, -1) : tok;
    const hitPrimary = primary.includes(tok) || (stem !== tok && primary.includes(stem));
    const hitFull = hitPrimary || fullHay.includes(tok) || (stem !== tok && fullHay.includes(stem));
    if (hitFull) {
      directHits += 1;
      if (hitPrimary) primaryHits += 1;
    } else {
      const syns = SEARCH_SYNONYMS[tok] || SEARCH_SYNONYMS[stem] || [];
      if (syns.some((syn) => fullHay.includes(syn))) {
        synonymHits += 1;
      }
    }
  }

  const totalHits = directHits + synonymHits;
  const strict = directHits === tokens.length;
  const phraseBonus = fullHay.includes(q) ? 20 : 0;
  const score =
    (strict ? 100 : 0) +
    phraseBonus +
    directHits * 10 +
    primaryHits * 4 +
    synonymHits * 6;

  return {
    matched: totalHits > 0,
    strict,
    directHits,
    totalHits,
    tokenCount: tokens.length,
    score,
  };
}

function rankSearchCandidates(candidates, query, getPrimary, getSecondary) {
  const q = normalizeQuery(query);
  if (!q) return { items: candidates, mode: "browse" };

  const scored = candidates
    .map((item, idx) => ({
      item,
      idx,
      ...scoreSearch(getPrimary(item), getSecondary(item), q),
    }))
    .filter((entry) => entry.matched);

  const strictMatches = scored.filter((e) => e.strict);
  if (strictMatches.length > 0) {
    strictMatches.sort((a, b) => b.score - a.score || a.idx - b.idx);
    return { items: strictMatches.map((e) => e.item), mode: "exact_all_tokens" };
  }

  const multiMatches = scored.filter((e) => e.tokenCount >= 3 ? e.totalHits >= 2 : e.totalHits >= 1);
  const pool = multiMatches.length > 0 ? multiMatches : scored;
  pool.sort((a, b) => b.score - a.score || b.directHits - a.directHits || a.idx - b.idx);
  return { items: pool.map((e) => e.item), mode: "ranked_overlap" };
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
  version: "1.0.2",
});

/* ---------------- Tool 1: search_motion3d_works ---------------- */
server.tool(
  "search_motion3d_works",
  "Search Motion3D's live catalog of 100% original 3D interactive website blueprints (Three.js, WebGL/GLSL, GSAP) by keyword, industry, interaction type, format category, or tier. Automatically includes newly published works.",
  {
    query: z.string().optional().describe("Free-text search across title, description, tags, and tech stack (EN or ZH)"),
    industry: z.string().optional().describe("Optional industry filter, e.g. ecommerce, tech-ai, architecture, creative-ui, editorial, fintech-saas"),
    interaction: z.string().optional().describe("Optional interaction filter, e.g. 3d-scene, scroll-story, cursor-physics, shop-cart, glsl-shader"),
    category: z.string().optional().describe("Optional format category: full-website, hero-landing, interactive-ui, webgl-shader"),
    tier: z.enum(["all", "free", "featured", "standard"]).optional().default("all").describe("Filter by access tier (default: all)"),
    limit: z.number().int().min(1).max(50).optional().default(12).describe("Maximum results to return (default: 12)"),
  },
  async ({ query, industry, interaction, category, tier, limit }) => {
    try {
      const cat = await client.getCatalog();
      const allItems = Array.isArray(cat.items) ? cat.items : [];
      const indQ = normalizeQuery(industry);
      const ixQ = normalizeQuery(interaction);
      const catQ = normalizeQuery(category);

      const preFiltered = allItems.filter((it) => {
        if (tier && tier !== "all" && it.tier !== tier) return false;
        if (catQ && normalizeQuery(it.category) !== catQ) return false;
        if (indQ) {
          const indMatch =
            normalizeQuery(it.industry_key) === indQ ||
            normalizeQuery(it.industry_en).includes(indQ) ||
            normalizeQuery(it.industry_zh).includes(indQ);
          if (!indMatch) return false;
        }
        if (ixQ) {
          const ixs = (it.interactions || []).map((x) => String(x).toLowerCase());
          if (!ixs.some((x) => x === ixQ || x.includes(ixQ))) return false;
        }
        return true;
      });

      const { items: filtered, mode: searchMode } = rankSearchCandidates(
        preFiltered,
        query,
        (it) => [it.slug, it.title_en, it.title_zh, it.one_liner_en, it.one_liner_zh],
        (it) => [
          it.industry_key,
          it.industry_en,
          it.industry_zh,
          it.category,
          it.category_en,
          it.category_zh,
          it.theme,
          ...(it.tags || []),
          ...(it.tech_stack || []),
          ...(it.interactions || []),
        ]
      );

      const origin = client.baseUrl;
      const results = filtered.slice(0, limit).map((it) => ({
        slug: it.slug,
        type: "work",
        title_en: it.title_en,
        title_zh: it.title_zh,
        tier: it.tier,
        is_free: it.tier === "free",
        category: it.category,
        industry: it.industry_key || it.industry_en,
        theme: it.theme,
        interactions: it.interactions || [],
        tech_stack: it.tech_stack || [],
        one_liner_en: it.one_liner_en,
        one_liner_zh: it.one_liner_zh,
        price_usd: it.tier === "free" ? 0 : it.pricing?.usd,
        price_cny: it.tier === "free" ? 0 : it.pricing?.cny,
        page_url: withMcpUtm(`${origin}/works/${it.slug}/`, "search_works"),
        live_preview_url: withMcpUtm(`${origin}${it.live_demo_url || `/preview/${it.slug}/`}`, "search_works"),
      }));

      const payload = {
        catalog_live_total: allItems.length,
        free_works_count: allItems.filter((x) => x.tier === "free").length,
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
  "Search Motion3D's live catalog of original Visual Video Agent Skills (SKILL.md + shot grammar + 3 palettes + local 1080p MP4 FFmpeg renderer) by category, keyword, access tier, or aspect ratio. Automatically includes every newly released Skill.",
  {
    query: z.string().optional().describe("Free-text search across skill name, tagline, tags, and category (EN or ZH)"),
    category: z.string().optional().describe("Optional category slug, e.g. launch-film, ui-demo, brand-ident, social-short, explainer, motion-craft, shot-pack"),
    access: z.enum(["all", "free", "pro"]).optional().default("all").describe("Filter by access level: all, free, or pro (default: all)"),
    aspect_ratio: z.string().optional().describe("Optional aspect ratio filter, e.g. 16:9, 9:16, 1:1"),
    limit: z.number().int().min(1).max(300).optional().default(15).describe("Maximum results to return (default: 15)"),
  },
  async ({ query, category, access, aspect_ratio, limit }) => {
    try {
      const data = await client.getSkillsCatalog();
      const allSkills = Array.isArray(data.skills) ? data.skills : [];
      const catQ = normalizeQuery(category);
      const arQ = normalizeQuery(aspect_ratio);

      const preFiltered = allSkills.filter((sk) => {
        const isFree = sk.access_level === "free" || sk.tier === "free";
        if (access === "free" && !isFree) return false;
        if (access === "pro" && isFree) return false;
        if (catQ) {
          const catMatch =
            normalizeQuery(sk.category) === catQ ||
            normalizeQuery(sk.category_en).includes(catQ) ||
            normalizeQuery(sk.category_zh).includes(catQ);
          if (!catMatch) return false;
        }
        if (arQ && normalizeQuery(sk.aspect_ratio) !== arQ) return false;
        return true;
      });

      const { items: filtered, mode: searchMode } = rankSearchCandidates(
        preFiltered,
        query,
        (sk) => [sk.slug, sk.name_en, sk.name_zh, sk.tagline_en, sk.tagline_zh],
        (sk) => [
          sk.category,
          sk.category_en,
          sk.category_zh,
          sk.aspect_ratio,
          ...(sk.tags || []),
          ...(sk.compatible_agents || []),
        ]
      );

      const origin = client.baseUrl;
      const results = filtered.slice(0, limit).map((sk) => {
        const isFree = sk.access_level === "free" || sk.tier === "free";
        return {
          slug: sk.slug,
          type: "skill",
          name_en: sk.name_en,
          name_zh: sk.name_zh,
          access_level: isFree ? "free" : "pro",
          is_free: isFree,
          category: sk.category,
          category_en: sk.category_en,
          category_zh: sk.category_zh,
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
        catalog_live_total: allSkills.length,
        free_skills_count: data.counts?.free ?? allSkills.filter((s) => s.access_level === "free" || s.tier === "free").length,
        categories: data.categories || [],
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
  "Get detailed specifications for a single Motion3D 3D web blueprint or Visual Video Agent Skill, including tech stack, color palettes, file list, access tier, and current entitlement.",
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
        const isFree = d.access_level === "free" || d.tier === "free";
        const out = {
          type: "skill",
          slug: d.slug,
          name_en: d.name_en,
          name_zh: d.name_zh,
          access_level: isFree ? "free" : "pro_membership_only",
          is_free: isFree,
          category: d.category,
          category_en: d.category_en,
          category_zh: d.category_zh,
          specs: {
            aspect_ratio: d.aspect_ratio,
            resolution: d.resolution,
            duration_s: d.default_duration_s,
            fps: d.fps,
            file_count: d.zip_info?.file_count,
            zip_size_kb: d.zip_info?.zip_size_kb,
          },
          compatible_agents: d.compatible_agents || [],
          render_engines: d.render_engines || [],
          palettes: d.palettes || [],
          use_cases_en: d.use_cases_en || [],
          use_cases_zh: d.use_cases_zh || [],
          files: (d.code_files || []).map((f) => ({ path: f.path, lines: f.lines, size_kb: f.size_kb })),
          entitlement: d.entitlement || null,
          page_url: withMcpUtm(`${origin}/skills/${slug}/`, "skill_detail"),
          upgrade_url: withMcpUtm(`${origin}/plans/`, "skill_detail"),
          install_hint: `Call install_motion3d_asset with { slug: "${slug}", type: "skill" } to download and extract into .agents/skills/${slug}/`,
        };
        return { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] };
      }

      const d = await client.getWorkDetail(slug);
      const isFree = d.tier === "free";
      const out = {
        type: "work",
        slug: d.slug,
        title_en: d.title_en,
        title_zh: d.title_zh,
        tier: d.tier,
        is_free: isFree,
        pricing: isFree ? { usd: 0, cny: 0 } : d.pricing,
        category_en: d.category_en,
        industry_en: d.industry_group_en || d.industry_en,
        theme: d.theme,
        tech_stack: d.tech_stack || [],
        interactions: d.interactions || [],
        palette: d.palette || [],
        one_liner_en: d.one_liner_en,
        one_liner_zh: d.one_liner_zh,
        layout_and_sections_en: d.layout_and_sections_en,
        motion_and_tech_en: d.motion_and_tech_en,
        files: (d.code_files || []).map((f) => ({ path: f.path, lines: f.lines, size_kb: f.size_kb })),
        specs: {
          file_count: d.zip_info?.file_count,
          zip_size_kb: d.zip_info?.zip_size_kb,
          critic_score: d.critic_score,
        },
        entitlement: d.entitlement || null,
        page_url: withMcpUtm(`${origin}/works/${slug}/`, "work_detail"),
        live_preview_url: withMcpUtm(`${origin}${d.live_demo_url || `/preview/${slug}/`}`, "work_detail"),
        upgrade_url: withMcpUtm(`${origin}/plans/`, "work_detail"),
        install_hint: `Call install_motion3d_asset with { slug: "${slug}", type: "work" } to download and extract the standalone 3D source bundle.`,
      };
      return { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] };
    } catch (err) {
      return formatErrorResult(err, { action: "get_motion3d_asset_detail" });
    }
  }
);

/* ---------------- Tool 4: install_motion3d_asset ---------------- */
server.tool(
  "install_motion3d_asset",
  "Download and extract a Motion3D Visual Video Agent Skill (SKILL.md + references + render_video.py) or 3D Interactive Web Blueprint source package into a local directory. All free MIT assets (3D sites + Video Skills) work anonymously without an API Token; Pro assets require MOTION3D_API_KEY and enforce member daily quotas.",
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
        asset_url: manifest.asset_url,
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
