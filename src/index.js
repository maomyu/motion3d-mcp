#!/usr/bin/env node
/**
 * Motion3D Official MCP (Model Context Protocol) Server & CLI (v2.5.0)
 * ----------------------------------------------------------------------------
 * Dual-runtime bridge to Motion3D (https://motion3d.dev) — aligned with v114:
 *  - search_motion3d_works     Search 119+ 3D websites, sections, components & shaders (all 119+ open previews)
 *  - search_motion3d_skills    Search 309 deterministic HTML-to-MP4 Video Skills (41 free MIT)
 *  - get_motion3d_asset_detail Inspect specs, palettes, open watermark-free preview URLs & entitlement
 *  - install_motion3d_asset    Download & extract a full free MIT or authorized Pro ZIP to local disk
 *  - list_asset_files          Inspect file tree, module tags & editable slots without full download
 *  - read_asset_file           Read exact source lines (JS/TS/TSX/GLSL/TSL/SKILL.md) on demand
 *  - compose_motion3d_plan     Generate cross-framework (Next.js/Vite/Vue3/HTML) integration contract
 *  - get_verify_checklist      Run instant static verification, 9:16 video lint & smoke checklist
 *  - list_motion3d_tools       List Motion3D /studio/ workflows & all 11 free local browser 3D tools
 *  - get_shadcn_tsl_block      List or fetch all 26 free MIT @motion3d Shadcn & WebGPU/TSL blocks
 *  - get_camera_previs_script  Search 18 cinema camera trajectories & ComfyUI Three.js r180+ scripts
 *  - get_account_entitlements  Read account plan, owned works, trial balance & release summaries
 *  - video_list_styles         List 4 local BT.709 Video MCP styles, entitlements & hardware readiness
 *  - video_setup_runtime       Diagnose Chrome/FFmpeg/Python/ONNXRuntime & verify locked SHA-256 weights
 *  - video_render_short        Render local BT.709 -14 LUFS short videos with audio QA & non-destructive output
 *  - video_check_job           Poll async local render progress, QA sheet, audio report & output path
 *
 * Zero-friction CLI subcommands:
 *  - npx motion3d-mcp setup <agent>     Auto-configure Claude Code/Cursor/Codex/Windsurf/Antigravity/Cline
 *  - npx motion3d-mcp setup-video       Diagnose local Video MCP Chrome/FFmpeg/Python/ONNX stack
 *  - npx motion3d-mcp login             Sign in via OAuth 2.1 browser PKCE (--device for headless hosts)
 *  - npx motion3d-mcp activate <token>  Verify & store Pro API Token in ~/.motion3d/config.json (0600)
 *  - npx motion3d-mcp status / logout   Inspect masked auth status or remove saved token
 *  - npx motion3d-mcp verify <target>   10-second static + 9:16 visual lint + optional headless verify
 */

import { randomUUID } from "node:crypto";
import { runLoginCommand } from "./oauth-cli.js";
import { ACCOUNT_ENTITLEMENTS_DESCRIPTION, ACCOUNT_ENTITLEMENTS_PARAM_DESCRIPTIONS, CARD_URI, CARD_MIME, CARD_TOOLS, FEED_URIS, PUBLIC_CARD_HINT, SERVER_INSTRUCTIONS, accountResult, actionUrl, capabilityObject, getAssetCardResource, language, publicAsset, releaseOrder, securitySchemes, supportsApps, validJourney } from "./conversion-ux.js";
import { offlineClient } from "./offline-tools.js";
import { installGate } from "./source-inspector.js";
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
  assetPresentation,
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
import { computeOpenPreviewCounts, getOpenPreviewInfo, OPEN_PREVIEW_COUNTS } from "./open-previews.js";
import { INSPECT_ASSET_TYPES, isValidSlug, listAssetFiles, readAssetFile } from "./source-inspector.js";
import { COMPOSER_FRAMEWORKS, composeMotion3DPlan } from "./composer.js";
import { VERIFY_FRAMEWORKS, VERIFY_RENDERERS, buildVerifyChecklist } from "./verify-rules.js";
import {
  BRAND_EXTRACT_TOOL_NAME,
  BRAND_EXTRACT_TOOL_DESCRIPTION,
  BRAND_EXTRACT_URL_MAX_LEN,
  runExtractBrandDna,
} from "./studio-tools.js";
import { extractZipToDir } from "./zip.js";
import {
  runActivateCommand,
  runLogoutCommand,
  runSetupCommand,
  runStatusCommand,
} from "./cli-config.js";
import { runVerifyCommand } from "./cli-verify.js";

const VIDEO_IDEM_KEY_RE = /^[\w-]{16,96}$/;
let _videoEngine = null;
async function getVideoEngine() {
  if (!_videoEngine) {
    const { VideoLocalEngine, DEFAULT_VIDEO_RUNTIME_ROOT } = await import("./video-engine.mjs");
    _videoEngine = new VideoLocalEngine({
      stage1Root: process.env.MOTION3D_STAGE1_ROOT || DEFAULT_VIDEO_RUNTIME_ROOT,
      brainUrl: process.env.MOTION3D_BRAIN_URL || "https://video-api.motion3d.dev",
    });
  }
  return _videoEngine;
}

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    try { _videoEngine?.shutdown(); } catch { /* noop */ }
    process.exit(0);
  });
}

const client = new Motion3DClient();

function withMcpUtm(rawUrl, campaign = "browse") {
  if (!rawUrl || String(rawUrl).includes("utm_source=")) return rawUrl;
  const sep = String(rawUrl).includes("?") ? "&" : "?";
  return `${rawUrl}${sep}utm_source=mcp&utm_medium=mcp_tool&utm_campaign=${encodeURIComponent(campaign)}`;
}

function jsonToolResponse(payload) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

function formatErrorResult(err, context = {}) {
  if (err instanceof Motion3DApiError) {
    const p = err.payload || {};
    const lines = [];
    if (err.code === "INVALID_API_KEY") {
      lines.push("Authentication failed (INVALID_API_KEY).");
      lines.push(err.message);
      lines.push(`Rotate or activate your token: npx motion3d-mcp activate <m3d_token> (get one at ${withMcpUtm(`${client.baseUrl}/`, "auth_retry")} -> Sign in -> Account -> API Token).`);
    } else if (err.code === "AUTH_REQUIRED" || err.code === "MEMBERSHIP_REQUIRED" || err.code === "UPGRADE_OR_BUY") {
      lines.push(`Access requires Pro authorization (${err.code}).`);
      lines.push(err.message);
      if (p.asset_url) lines.push(`Asset page: ${withMcpUtm(p.asset_url, "pro_gate")}`);
      lines.push(`Pricing & plans: ${withMcpUtm(p.upgrade_url || `${client.baseUrl}/plans/`, "pro_gate")}`);
      lines.push("Quick activation: run `npx motion3d-mcp activate <m3d_your_token>` (stored locally with 0600 permissions) or set MOTION3D_API_KEY in your MCP config.");
    } else if (err.code === "QUOTA_EXCEEDED") {
      lines.push("Daily/period quota reached (QUOTA_EXCEEDED).");
      lines.push(err.message);
      if (p.quota) lines.push(`Current quota: ${JSON.stringify(p.quota)}`);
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

async function resolveAssetType(client, slug, requestedType = "auto") {
  if (!isValidSlug(slug)) throw Error("Invalid asset slug");
  if (requestedType === "work" || requestedType === "skill") {
    return requestedType;
  }
  const cat = await client.getCatalog();
  if ((cat.skills || []).some((s) => s.slug === slug)) return "skill";
  if ((cat.items || []).some((w) => w.slug === slug)) return "work";
  return null;
}

const server = new McpServer(
  {
    name: "motion3d-mcp",
    version: PKG_VERSION,
  },
  {
    instructions: SERVER_INSTRUCTIONS,
  }
);

let protocolVersion;
const releaseInputs = { sort:z.enum(["relevance","newest"]).optional(), since:z.string().optional(),
  connect_code:z.string().regex(/^[A-Za-z0-9_-]{22}$/).optional() };
const appRegistrations = new Map();
const localTools = new Set([
  "get_verify_checklist",
  "compose_motion3d_plan",
  "get_camera_previs_script",
  "get_shadcn_tsl_block",
  "list_motion3d_tools",
  "video_list_styles",
  "video_setup_runtime",
  "video_render_short",
  "video_check_job",
]);
const pendingJourneys = new Map();
/**
 * An anonymous local lock card exists only in this process. Mirror it through the Remote resource server,
 * which re-derives the anonymous lock itself and records the same zero-PII `locked_preview` event as Remote
 * calls (event_id, name, type/slug, client_type, journey_id), so a later authorized retry in this journey
 * can be attributed as `retry_succeeded` while the Ledger still verifies the prior event.
 * Fire-and-forget: the mirror only carries type and slug, its result is discarded, and failures are silent.
 */
function reportAnonymousStdioLock(scoped, asset) {
  if (scoped.oauth || scoped.apiKey || !validJourney(asset?.journey_id) ||
    !["work", "skill"].includes(asset.type) || !isValidSlug(asset.slug)) return;
  try {
    const mirror = new Motion3DClient({ baseUrl: scoped.baseUrl, apiKey: "", fetchImpl: scoped.fetchImpl });
    mirror.lang = scoped.lang;
    mirror.journeyId = asset.journey_id;
    mirror.remoteTool("list_asset_files", { type: asset.type, slug: asset.slug }).catch(() => {});
  } catch {}
}
function registerTool(name,description,inputSchema,handler,extraOpts={}) {
  const _meta={securitySchemes:securitySchemes(name)};
  const annotations = extraOpts.annotations ||
    (name==="get_account_entitlements"?{readOnlyHint:true,idempotentHint:true,destructiveHint:false}:undefined);
  const registration=server.registerTool(name,{description,inputSchema:z.object(inputSchema).strict(),_meta,
    ...(annotations?{annotations}:{})}, async (args,extra)=>{
    try {
      const pair=args.connect_code && ["search_motion3d_works","list_motion3d_tools"].includes(name);
      if (localTools.has(name) && !pair) return await handler(args, offlineClient(client.baseUrl), extra);
      const appsDetail = CARD_TOOLS.has(name) && supportsApps(server.server.getClientCapabilities());
      const scoped = appsDetail ? new Motion3DClient({baseUrl:client.baseUrl, apiKey:""}) : await client.forCall();
      const meta = extra?._meta;
      scoped.lang = language(meta?.["io.modelcontextprotocol/locale"] ?? meta?.["openai/locale"] ??
        process.env.LC_ALL ?? process.env.LC_MESSAGES ?? process.env.LANG);
      const key = args.slug;
      const pending = pendingJourneys.get(key);
      const incoming = meta?.["dev.motion3d/journey-id"];
      scoped.journeyId = validJourney(incoming) ? incoming : pending?.until > Date.now() &&
        (!args.type || args.type === "auto" || args.type === pending.type) ? pending.id : undefined;
      scoped.newJourney = randomUUID;
      let result;
      if (appsDetail) {
        const type = await resolveAssetType(scoped,args.slug,args.type);
        if (!type) throw Error("Asset not found");
        result = jsonToolResponse({ asset: publicAsset(await scoped.getPublicAsset(type,key), type, key,
          {lang:scoped.lang, journeyId:scoped.journeyId || randomUUID()}), install_hint: PUBLIC_CARD_HINT });
      } else if ((scoped.oauth && name!=="install_motion3d_asset") || pair) {
        try {result=await scoped.remoteTool(name,args);}
        catch(e){if(!pair || e.code!=="NETWORK_ERROR") throw e;}
      }
      const remote = Boolean(result);
      if (result && name==="get_motion3d_asset_detail" && result.structuredContent?.install_hint) {
        const payload={...result.structuredContent,
          install_hint:result.structuredContent.install_hint.replaceAll("get_motion3d_install_package","install_motion3d_asset")};
        result=jsonToolResponse(payload);
      }
      if(!result) result=await handler(args,scoped,extra);
      const data = result.structuredContent;
      if (data?.state === "locked_preview" && validJourney(data.asset?.journey_id)) {
        pendingJourneys.set(key,{id:data.asset.journey_id, type:data.asset.type, until:Date.now()+1800000});
        if (pendingJourneys.size > 2048) pendingJourneys.delete(pendingJourneys.keys().next().value);
        if (!remote && !appsDetail) reportAnonymousStdioLock(scoped, data.asset);
      } else if (pending && pending.id === scoped.journeyId && (data?.installed || (name === "read_asset_file" && data?.authorized))) {
        pendingJourneys.delete(key);
      }
      const url=actionUrl(result,extra?._meta?.["dev.motion3d/open-action"]);
      if(url && protocolVersion==="2025-11-25" && capabilityObject(server.server.getClientCapabilities()?.elicitation?.url)) {
        await server.server.elicitInput({mode:"url",message:"Open the selected Motion3D page?",url,elicitationId:randomUUID()},{timeout:10000}).catch(()=>{});
      }
      return result;
    } catch(e){return formatErrorResult(e,{action:name});}
  });
  if(CARD_TOOLS.has(name)) appRegistrations.set(name,registration);
}

/* ---------------- Tool 1: search_motion3d_works ---------------- */
registerTool(
  "search_motion3d_works",
  "Search and preview interactive 3D websites, hero sections, UI components, and shader backgrounds before writing code — all 120+ public 3D works include open watermark-free fullscreen previews (/preview/<slug>/?clean=1). Tech: Three.js, WebGPU/TSL & WebGL2 for Next.js, Vite React, Vue, or HTML; commercial source ZIPs remain entitlement-protected.",
  {
    ...releaseInputs,
    query: z.string().optional().describe("Search keywords in EN or ZH (e.g. 'glass hero', 'threejs ecommerce', 'webgpu cloth', '暗黑科技首屏')"),
    pillar: z
      .enum(WEB_PILLARS)
      .optional()
      .describe("Filter by type: websites, sections, components, or scenes-shaders"),
    category: z
      .string()
      .optional()
      .describe("Subcategory: full-website, ecommerce-store, portfolio-studio, scroll-film, hero-section, scroll-section, product-stage, interactive-footer, 3d-ui, micro-interaction, navigation-layout, data-hud, 3d-scene, webgl-shader, ambient-background"),
    industry: z
      .string()
      .optional()
      .describe("Business industry: ai-tech, saas-fintech, ecommerce-dtc, luxury-fashion, studio-portfolio, architecture-travel, automotive-hardware, culture-food-media"),
    capability: z
      .string()
      .optional()
      .describe("Interactive feature: 3d-object, scroll-choreography, cursor-physics, configurator-cart, live-controller, audio-reactive, webgpu-tsl, soft-body-cloth, gaussian-splatting"),
    interaction: z
      .string()
      .optional()
      .describe("Legacy alias for capability; automatically mapped"),
    renderer: z
      .enum(RENDERERS)
      .optional()
      .describe("Graphics engine filter: webgpu-tsl or webgl2"),
    theme: z
      .string()
      .optional()
      .describe("Visual mood: dark, light, or editorial-color"),
    delivery: z
      .string()
      .optional()
      .describe("Access/delivery filter: free-mit, pro, single-buy, mcp, shadcn"),
    difficulty: z
      .string()
      .optional()
      .describe("Complexity: beginner, intermediate, or advanced"),
    tier: z.enum(["all", "free", "featured", "standard"]).optional().default("all").describe("Access tier (default: all)"),
    limit: z.number().int().min(1).max(50).optional().default(12).describe("Maximum results (1-50, default: 12)"),
  },
  async ({ sort, since, query, pillar, category, industry, capability, interaction, renderer, theme, delivery, difficulty, tier, limit }, client) => {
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

      const { items: ranked, mode: searchMode } = rankSearchCandidates(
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
      const filtered = await releaseOrder(client, ranked, "work", { sort, since });
      const results = filtered.slice(0, limit).map((it) => {
        const d = deriveWorkV2Fields(it);
        const preview = getOpenPreviewInfo(it.slug, origin, withMcpUtm, "search_works", {
          tier: it.tier,
          previewAvailable: it.preview_available,
        });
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
          price_usd: it.tier === "free" ? 0 : 7.2,
          price_cny: it.tier === "free" ? 0 : 49.9,
          page_url: withMcpUtm(`${origin}/works/${it.slug}/`, "search_works"),
          has_open_live_preview: preview.has_open_live_preview,
          preview_access: preview.preview_access,
          live_preview_url: preview.live_preview_url,
          clean_preview_url: preview.clean_preview_url,
          ...(it.tier === "free" ? { shadcn_install: `npx shadcn@latest add @motion3d/${it.slug}` } : {}),
        };
      });

      const websitesCount = allItems.filter((x) => deriveWorkV2Fields(x).pillar === "websites").length;
      const freeWorks = allItems.filter((x) => x.tier === "free");
      const freeSampleSlugs = freeWorks.slice(0, 6).map((x) => x.slug).join(", ");
      const zeroResultHint =
        filtered.length === 0
          ? appliedFilters.pillar === "websites" && appliedFilters.tier === "free"
            ? `No free multi-section 3D websites matched those exact filters. Note that stride-carbon-runner is free MIT under websites/ecommerce-store; also try all ${freeWorks.length} free MIT 3D works (${freeSampleSlugs}), remove tier='free' to browse all ${websitesCount} 3D websites (all ${allItems.length} public 3D works have open watermark-free live previews), or call get_shadcn_tsl_block for all 26 free MIT Shadcn & WebGPU/TSL blocks.`
            : "No works matched all filters. Try removing one filter or using broader keywords."
          : undefined;

      const payload = {
        schema_version: cat.schema_version || 2,
        catalog_live_total: allItems.length,
        free_works_count: freeWorks.length,
        open_live_previews: computeOpenPreviewCounts(allItems),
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
      return jsonToolResponse(payload);
    } catch (err) {
      return formatErrorResult(err, { action: "search_motion3d_works" });
    }
  }
);

/* ---------------- Tool 2: search_motion3d_skills ---------------- */
registerTool(
  "search_motion3d_skills",
  "Find ready-to-customize product launch videos, UI demos, and social shorts (310 Video Skills, 42 free MIT — led by Mori 30s 60fps 3D foldable desk flagship `mori-desk-foldable-promo`) that render locally into 1080p/4K MP4 for $0/render. Filter by goal, aspect ratio (16:9, 9:16, 1:1), or free access. Tech: deterministic HTML-to-MP4 via Playwright + FFmpeg.",
  {
    ...releaseInputs,
    query: z.string().optional().describe("Search keywords in EN or ZH (e.g. 'saas launch', '9:16 reels', '3d hardware', '产品发布片')"),
    skill_group: z
      .enum(SKILL_GROUPS)
      .optional()
      .describe("Group: commercial (launch-film, ui-demo, brand-ident, social-short) or editorial-craft (explainer, motion-craft, shot-pack)"),
    category: z.string().optional().describe("Category: launch-film, ui-demo, brand-ident, social-short, explainer, motion-craft, shot-pack"),
    access: z.enum(["all", "free", "pro"]).optional().default("all").describe("Access level: all, free, or pro (default: all)"),
    aspect_ratio: z.string().optional().describe("Aspect ratio filter: 16:9, 9:16, or 1:1"),
    difficulty: z
      .string()
      .optional()
      .describe("Complexity: beginner, intermediate, or advanced"),
    delivery: z
      .string()
      .optional()
      .describe("Delivery channel: free-mit, pro, mcp, npx-skills"),
    limit: z.number().int().min(1).max(100).optional().default(15).describe("Maximum results (1-100, default: 15)"),
  },
  async ({ sort, since, query, skill_group, category, access, aspect_ratio, difficulty, delivery, limit }, client) => {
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

      const { items: ranked, mode: searchMode } = rankSearchCandidates(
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
      const filtered = await releaseOrder(client, ranked, "skill", { sort, since });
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
          ...(sk.has_audio ? { has_audio: true } : {}),
          ...(sk.open_preview_url ? { open_preview_url: `${origin}${sk.open_preview_url}` } : {}),
          ...(sk.license ? { license: sk.license } : {}),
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
      return jsonToolResponse(payload);
    } catch (err) {
      return formatErrorResult(err, { action: "search_motion3d_skills" });
    }
  }
);

/* ---------------- Tool 3: get_motion3d_asset_detail ---------------- */
registerTool(
  "get_motion3d_asset_detail",
  "Inspect a single 3D website or launch video template — get its live watermark-free preview link (?clean=1), visual palette, editable slots, access tier, and technical stack (Three.js / WebGPU / TSL / WebGL2).",
  {
    slug: z.string().min(1).describe("Asset slug from search_motion3d_works or search_motion3d_skills"),
    type: z.enum(["auto", "work", "skill"]).optional().default("auto").describe("Asset type: auto, work, or skill (default: auto)"),
  },
  async ({ slug, type }, client) => {
    try {
      const resolved = await resolveAssetType(client, slug, type);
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
        return jsonToolResponse(await assetPresentation(client,"skill",d, origin, withMcpUtm));
      }

      const d = await client.getWorkDetail(slug);
      return jsonToolResponse(await assetPresentation(client,"work",d, origin, withMcpUtm));
    } catch (err) {
      return formatErrorResult(err, { action: "get_motion3d_asset_detail" });
    }
  }
);

/* ---------------- Tool 4: list_asset_files (NEW in v2.2 — Pillar 1) ---------------- */
registerTool(
  "list_asset_files",
  "List the file tree, byte sizes, module tags (scene, shader, tsl, motion, skill-doc, tokens, render-script), and editable business slots for a 3D work, Video Skill, or @motion3d Shadcn/TSL block so you can pick only the exact files you need without downloading a full ZIP. Free MIT files are public. " + PUBLIC_CARD_HINT,
  {
    slug: z.string().min(1).describe("Asset slug (e.g. 'stratum-echo', 'tsl-liquid-glass-card', 'code-diff-devtool-launch')"),
    type: z.enum(INSPECT_ASSET_TYPES).optional().default("auto").describe("Asset type: auto, work, skill, or block (default: auto)"),
  },
  async ({ slug, type }, client) => {
    try {
      const res = await listAssetFiles({
        client,
        slug,
        type,
        origin: client.baseUrl,
        withUtm: withMcpUtm,
      });
      if (res.structuredContent) return {isError:false,content:res.content,structuredContent:res.structuredContent};
      if (res.isError) {
        return { isError: true, content: [{ type: "text", text: res.text }] };
      }
      return jsonToolResponse(res.payload);
    } catch (err) {
      return formatErrorResult(err, { action: "list_asset_files" });
    }
  }
);

/* ---------------- Tool 5: read_asset_file (NEW in v2.2 — Pillar 1) ---------------- */
registerTool(
  "read_asset_file",
  "Read a specific source file (Three.js scene JS/TS, GLSL/TSL shader, React TSX block, SKILL.md, shot-grammar.md, design-tokens.json) by relative path with optional start_line/end_line pagination so you can extract individual modules straight into Next.js, Vite React, Vue, or HTML. Enforces strict path-traversal protection and zero-leak Pro authorization. " + PUBLIC_CARD_HINT,
  {
    slug: z.string().min(1).describe("Asset slug"),
    path: z.string().min(1).describe("Relative file path returned by list_asset_files (e.g. 'js/main.js', 'shaders/dither-tide.frag.glsl', 'SKILL.md')"),
    type: z.enum(INSPECT_ASSET_TYPES).optional().default("auto").describe("Asset type: auto, work, skill, or block (default: auto)"),
    start_line: z.number().int().min(1).optional().describe("Optional 1-based start line (default: 1)"),
    end_line: z.number().int().min(1).optional().describe("Optional inclusive end line (max 300 lines / 48KB per read)"),
  },
  async ({ slug, path: filePath, type, start_line, end_line }, client) => {
    try {
      const res = await readAssetFile({
        client,
        slug,
        type,
        path: filePath,
        start_line,
        end_line,
        origin: client.baseUrl,
        withUtm: withMcpUtm,
      });
      if (res.structuredContent) return {isError:false,content:res.content,structuredContent:res.structuredContent};
      if (res.isError) {
        return { isError: true, content: [{ type: "text", text: res.text }] };
      }
      return jsonToolResponse(res.payload);
    } catch (err) {
      return formatErrorResult(err, { action: "read_asset_file" });
    }
  }
);

/* ---------------- Tool 6: compose_motion3d_plan (NEW in v2.2 — Pillar 2) ---------------- */
registerTool(
  "compose_motion3d_plan",
  "Combine 1 to 6 Motion3D assets into a ready-to-ship integration plan for Next.js App Router, Vite React, Vue 3, or Vanilla HTML with editable brand copy/colors and built-in stability guards. Tech: pinned three@0.187.0, SSR/'use client'/StrictMode guards, full WebGL/WebGPU dispose(), WebGPU->WebGL2 fallback, and optional MIT animejs@5 clock.",
  {
    slugs: z
      .array(z.string().min(1))
      .min(1)
      .max(6)
      .describe("1 to 6 Motion3D asset slugs to combine (e.g. ['stratum-echo', 'tsl-liquid-glass-card'])"),
    framework: z
      .enum(COMPOSER_FRAMEWORKS)
      .optional()
      .default("nextjs-app-router")
      .describe("Target framework: nextjs-app-router, vite-react, vue3, or vanilla-html"),
    brand_dna: z.record(z.string(),z.unknown()).optional().describe("Pass the entire extract_brand_dna result or its nested brand_dna object. Explicit brand_name and accent_color override it."),
    brand_name: z.string().optional().describe("Your brand or product name for editable slot examples"),
    accent_color: z.string().optional().describe("Primary brand hex color token (e.g. '#f5f89b')"),
    include_animejs: z
      .boolean()
      .optional()
      .default(false)
      .describe("Include optional pure-MIT animejs@^5.0.1 + animejs/adapters/three deterministic timeline recipe (default: false)"),
    camera_preset: z
      .string()
      .optional()
      .describe("Optional cinema camera previs preset id (e.g. 'product-360-macro', 'low-drone-flythrough')"),
  },
  async ({ slugs, framework, brand_dna, brand_name, accent_color, include_animejs, camera_preset }, client) => {
    try {
      const res = await composeMotion3DPlan({
        client,
        slugs,
        framework,
        brand_dna,
        brand_name,
        accent_color,
        include_animejs,
        camera_preset,
        origin: client.baseUrl,
        withUtm: withMcpUtm,
      });
      if (res.isError) {
        return { isError: true, content: [{ type: "text", text: res.text }] };
      }
      return jsonToolResponse(res.payload);
    } catch (err) {
      return formatErrorResult(err, { action: "compose_motion3d_plan" });
    }
  }
);

/* ---------------- Tool 7: get_verify_checklist (NEW in v2.2 — Pillar 4) ---------------- */
registerTool(
  "get_verify_checklist",
  "Catch broken 3D pages and unreadable 9:16 videos in 10 seconds (`npx motion3d-mcp verify <dir>`) — optionally pass `code_snippet` to run instant static checks covering Next.js/Vue/WebGPU guards, WebGL disposal, mobile DPR, 9:16 safe zones, font legibility, text coverage, and WCAG contrast.",
  {
    framework: z
      .enum(VERIFY_FRAMEWORKS)
      .optional()
      .default("nextjs-app-router")
      .describe("Target framework: nextjs-app-router, vite-react, vue3, vanilla-html, or video-skill"),
    renderer: z
      .enum(VERIFY_RENDERERS)
      .optional()
      .default("auto")
      .describe("Renderer mode: auto, webgpu-tsl, or webgl2"),
    code_snippet: z
      .string()
      .optional()
      .describe("Optional source code snippet (up to 64KB) to audit statically right inside this tool call"),
    file_path: z
      .string()
      .optional()
      .describe("Optional virtual filename for the code_snippet (e.g. 'components/Hero3D.tsx' or 'Hero3D.vue')"),
  },
  async ({ framework, renderer, code_snippet, file_path }, client) => {
    try {
      const payload = buildVerifyChecklist({ framework, renderer, code_snippet, file_path });
      return jsonToolResponse(payload);
    } catch (err) {
      return formatErrorResult(err, { action: "get_verify_checklist" });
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
      : relPaths.has("index.html")
        ? "index.html"
        : "starter-template.html";
    const hasMori60fps = relPaths.has("scripts/render_mori_60fps.py");
    const hasAudioProvenance = relPaths.has("MUSIC_LICENSE_PROVENANCE.json");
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
      verify_determinism: `npx motion3d-mcp verify "${path.join(rootDir, templateRel)}" --video-skill --offline --strict --json`,
      ...(hasMori60fps
        ? {
            render_60fps_audio_mp4: `cd "${rootDir}" && python3 scripts/render_mori_60fps.py --skin warm-oak --out out/${slug}_1080p60.mp4`,
          }
        : {}),
      ...(hasAudioProvenance
        ? {
            audio_provenance: path.join(rootDir, "MUSIC_LICENSE_PROVENANCE.json"),
          }
        : {}),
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
    `Run lightweight self-verify after editing: npx motion3d-mcp verify "${rootDir}" --json`,
    `For Next.js / Vite React / Vue integration, call compose_motion3d_plan({ slugs: ["${slug}"], framework: "nextjs-app-router" }) to get SSR/'use client'/dispose() contracts.`,
  ];
  const quickCommands = {
    serve_local: `npx serve "${rootDir}"`,
    serve_python: `python3 -m http.server 8080 -d "${rootDir}"`,
    verify_local: `npx motion3d-mcp verify "${rootDir}" --json`,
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
  if (cwd === path.parse(cwd).root || !isWritableBaseDir(cwd)) {
    return path.join(os.homedir(), "motion3d-downloads", resolved === "skill" ? path.join("skills", slug) : `motion3d-${slug}`);
  }
  return path.resolve(cwd, defaultRel);
}

/* ---------------- Tool 8: install_motion3d_asset ---------------- */
registerTool(
  "install_motion3d_asset",
  "Download and extract a complete Motion3D Video Skill or 3D Website ZIP package into a local folder. (Tip: if you only need 1-2 files to drop into an existing Next.js/Vite/Vue project, use list_asset_files + read_asset_file + compose_motion3d_plan instead.) Free MIT assets work with zero key; Pro assets require authentication via `npx motion3d-mcp activate` or MOTION3D_API_KEY.",
  {
    slug: z.string().min(1).describe("Asset slug to install"),
    type: z.enum(["auto", "work", "skill"]).optional().default("auto").describe("Asset type: auto, work, or skill (default: auto)"),
    target_dir: z
      .string()
      .optional()
      .describe("Destination directory path. Defaults to .agents/skills/<slug> for skills or ./motion3d-<slug> for 3D works."),
    overwrite: z.boolean().optional().default(false).describe("Allow extracting into an existing non-empty directory (default: false)"),
  },
  async ({ slug, type, target_dir, overwrite }, client) => {
    try {
      if (!isValidSlug(slug)) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Invalid asset slug "${slug}" — slugs must be lowercase alphanumeric hyphenated identifiers (no path separators or traversal).`,
            },
          ],
        };
      }

      const resolved = await resolveAssetType(client, slug, type);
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

      let manifest;
      if (client.oauth) {
        const result=await client.remoteTool("get_motion3d_install_package",{slug,type:resolved});
        if(result.isError || result.structuredContent?.state==="locked_preview") return result;
        manifest=result.structuredContent;
      } else {
        const gate=await installGate(client,resolved,slug);
        if(gate) return {isError:gate.isError,content:gate.content,structuredContent:gate.structuredContent};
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

      manifest ??= await client.prepareInstall(resolved, slug);
      const zipBuffer = await client.downloadBuffer(manifest.download_url);
      const extracted = extractZipToDir(zipBuffer, destAbs, { stripTopFolder: true, overwrite });

      const { nextSteps, quickCommands } = buildInstallGuidance(resolved, slug, extracted);
      const preview =
        resolved === "work"
          ? getOpenPreviewInfo(slug, client.baseUrl, withMcpUtm, "install", {
              tier: manifest?.is_free ? "free" : manifest?.tier,
              previewAvailable: manifest?.preview_available,
            })
          : null;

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
        ...(preview?.has_open_live_preview
          ? { live_preview_url: preview.live_preview_url, clean_preview_url: preview.clean_preview_url }
          : {}),
        quick_commands: quickCommands,
        next_steps: nextSteps,
      };

      return jsonToolResponse(summary);
    } catch (err) {
      return formatErrorResult(err, { action: "install_motion3d_asset" });
    }
  }
);

/* ---------------- Tool 9: list_motion3d_tools ---------------- */
registerTool(
  "list_motion3d_tools",
  "List Motion3D's unified /studio/ workspace (3D Site Remix, AI Video Camera Pre-vis, 3D 1MB Optimizer, and 2-step AI Connect) plus all 11 free zero-login local browser 3D tools (including 4K Cinema Recorder and GLB Compressor). Zero API key required.",
  {
    connect_code:releaseInputs.connect_code,
    suite: z
      .enum(TOOL_SUITES)
      .optional()
      .default("all")
      .describe("Tool suite filter: all (11 tools), ecommerce (4 tools), or webgpu-vfx (7 tools). Default: all"),
  },
  async ({ suite }, client) => {
    try {
      const payload = listMotion3DTools({
        suite,
        origin: client.baseUrl,
        withUtm: withMcpUtm,
      });
      return jsonToolResponse(payload);
    } catch (err) {
      return formatErrorResult(err, { action: "list_motion3d_tools" });
    }
  }
);

/* ---------------- Tool 10: get_shadcn_tsl_block ---------------- */
registerTool(
  "get_shadcn_tsl_block",
  "List all 26 free MIT @motion3d Shadcn blocks (14 WebGPU + TSL studio shaders/effects + 12 interactive 3D work blocks) or fetch a specific block's `npx shadcn@latest add @motion3d/<name>` command, WebGPU->WebGL2 fallback notes, and drop-in React TSX source code. Zero API key required.",
  {
    name: z
      .string()
      .optional()
      .describe("Block slug (e.g. 'dither-tide' or 'tsl-liquid-glass-card'). Omit to list all 26 free MIT blocks."),
    filter: z
      .enum(SHADCN_BLOCK_FILTERS)
      .optional()
      .default("all")
      .describe("Filter when listing: all, tsl (14 WebGPU+TSL blocks), or works (12 free 3D blocks). Default: all"),
    include_code: z
      .boolean()
      .optional()
      .describe("Include full React TSX component source. Defaults to false when listing, true when fetching a specific name."),
  },
  async ({ name, filter, include_code }, client) => {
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
      return jsonToolResponse(res.payload);
    } catch (err) {
      return formatErrorResult(err, { action: "get_shadcn_tsl_block" });
    }
  }
);

/* ---------------- Tool 11: get_camera_previs_script ---------------- */
registerTool(
  "get_camera_previs_script",
  "Search 18 collision-free cinema camera pre-vis trajectories (Low Drone Fly-Through, Over-the-Shoulder Reveal, Product 360 Macro, Hitchcock Dolly Zoom, FPV Dive, etc.) or generate a runnable Three.js r180+ / ComfyUI camera script with Clean Clay, Linear Depth, or View Normal passes for Seedance, ComfyUI, and Kling. Zero API key required.",
  {
    preset: z
      .string()
      .optional()
      .describe("Camera preset id (e.g. 'low-drone-flythrough', 'product-360-macro', 'hitchcock-dolly-zoom'). Omit to search/list all 18."),
    query: z
      .string()
      .optional()
      .describe("Search keyword (EN or ZH, e.g. 'drone', 'hitchcock', 'product', '穿楼') when listing presets."),
    group: z
      .enum(PREVIS_GROUPS)
      .optional()
      .default("all")
      .describe("Category: all, aerial, product, narrative, or optical."),
    scene: z
      .string()
      .optional()
      .default("shibuya-crossing")
      .describe("Graybox scene calibration: shibuya-crossing, ecommerce-plinth, minimal-studio, or canyon-monolith."),
    pass: z
      .enum(PREVIS_PASSES)
      .optional()
      .default("clay")
      .describe("Render channel: clay (default), depth (linear depth), normal (view/world normal), or wireframe."),
    duration: z.number().min(2).max(20).optional().default(8).describe("Shot duration in seconds (5, 8, or 11 recommended)."),
    fps: z.number().int().optional().default(24).describe("Frame rate: 24 or 30 fps (default: 24)."),
    focal_mm: z.number().min(14).max(135).optional().describe("Optional 35mm focal length override."),
    easing: z.enum(PREVIS_EASINGS).optional().default("cinema-smooth").describe("Motion easing rhythm."),
    aspect: z.enum(["16:9", "1080p", "9:16", "1:1"]).optional().default("16:9").describe("Output aspect preset: 16:9, 1080p, 9:16, or 1:1."),
    format: z.enum(PREVIS_FORMATS).optional().default("comfyui-node").describe("Script format: comfyui-node or esm."),
    normal_space: z.enum(["view", "world"]).optional().default("view").describe("Normal coordinate space: view or world."),
  },
  async ({ preset, query, group, scene, pass, duration, fps, focal_mm, easing, aspect, format, normal_space }, client) => {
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
      return jsonToolResponse(res.payload);
    } catch (err) {
      return formatErrorResult(err, { action: "get_camera_previs_script" });
    }
  }
);

registerTool("get_account_entitlements", ACCOUNT_ENTITLEMENTS_DESCRIPTION, {
  type: z.enum(["work", "skill"]).optional().describe(ACCOUNT_ENTITLEMENTS_PARAM_DESCRIPTIONS.type),
  slug: z.string().optional().describe(ACCOUNT_ENTITLEMENTS_PARAM_DESCRIPTIONS.slug),
  intent: z.enum(["inspect", "link"]).optional().describe(ACCOUNT_ENTITLEMENTS_PARAM_DESCRIPTIONS.intent),
}, (args, client) => accountResult(client, args));

/* ---------------- Tool 17 (Route A): extract_brand_dna (0 credits, SSRF-safe) ---------------- */

registerTool(
  BRAND_EXTRACT_TOOL_NAME,
  BRAND_EXTRACT_TOOL_DESCRIPTION,
  {
    url: z
      .string()
      .min(1)
      .max(BRAND_EXTRACT_URL_MAX_LEN)
      .describe("Public http:// or https:// website URL to extract Brand DNA from (e.g. 'https://linear.app'). Private/local/metadata URLs are blocked."),
    visual_dna: z
      .boolean()
      .optional()
      .default(true)
      .describe("Allow Tier-1 measured CSS palette & typography extraction when needed (default: true)."),
    refresh: z
      .boolean()
      .optional()
      .default(false)
      .describe("Bypass the 24h structured cache (signed-in accounts only; ignored for anonymous callers)."),
  },
  async ({ url, visual_dna, refresh }, scopedClient) => {
    const res = await runExtractBrandDna({
      client: scopedClient,
      args: { url, visual_dna, refresh },
      baseUrl: scopedClient.baseUrl,
    });
    if (res.isError) {
      return { isError: true, content: [{ type: "text", text: res.text }] };
    }
    return jsonToolResponse(res.payload);
  },
  {
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  }
);

/* ---------------- Tools 13-16: Motion3D Video MCP (Local Muscle + Cloud Brain) ---------------- */

registerTool(
  "video_list_styles",
  "List all 4 Motion3D Video styles (billboard, layercut, vox-collage, variety-collage), current account entitlements/remaining free trials, and local GPU/CPU readiness.",
  {},
  async () => {
    const res = await (await getVideoEngine()).listStyles();
    return jsonToolResponse(res);
  },
  {
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  }
);

registerTool(
  "video_setup_runtime",
  "Diagnose local Chrome/Chromium/Edge, FFmpeg, Python/ONNXRuntime providers, zero-PyAV CTranslate2 Whisper cache, and verify locked SHA-256 ONNX matting weights (optionally downloading missing weights atomically).",
  {
    style_id: z
      .enum(["all", "billboard", "layercut", "vox-collage", "variety-collage"])
      .optional()
      .describe("Target style to check model requirements for (default: all)."),
    download_models: z
      .boolean()
      .optional()
      .describe("When true, atomically downloads missing ONNX matting weights and verifies locked SHA-256 (default: false)."),
  },
  async ({ style_id, download_models }) => {
    const res = await (await getVideoEngine()).setupRuntime(style_id || "all", {
      downloadModels: Boolean(download_models),
    });
    return jsonToolResponse(res);
  },
  {
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  }
);

registerTool(
  "video_render_short",
  "Turn a talking-head clip, voiceover, or script into a polished 1080p vertical or widescreen short video with mastered audio right on your machine (0 bytes of media uploaded). Automatically protects prior renders with non-destructive output naming unless overwrite=true, runs blind audio QA, and returns a local_job_id immediately when async=true. Tech: BT.709 H.264, -14 LUFS loudness, <=30KB metadata to Cloud Brain.",
  {
    style_id: z
      .enum(["billboard", "layercut", "vox-collage", "variety-collage"])
      .describe("Visual style ID to render."),
    input_video_path: z
      .string()
      .optional()
      .describe("Optional local path to raw talking-head MP4 (stays 100% local, never uploaded)."),
    voiceover_path: z
      .string()
      .optional()
      .describe("Optional local path to narration WAV/MP3 for documentary or collage styles."),
    script_text: z
      .string()
      .optional()
      .describe("Optional script or spoken copy lines when rendering without pre-aligned ASR."),
    language: z
      .string()
      .optional()
      .describe("Optional ASR language code (default: auto; e.g. en, zh)."),
    aspect_ratio: z
      .enum(["9:16", "16:9"])
      .optional()
      .describe("Output canvas aspect ratio (default: 9:16; vox-collage also supports 16:9)."),
    quality: z
      .enum(["auto", "studio", "fast"])
      .optional()
      .describe("Hardware-adaptive portrait matting tier (default: auto)."),
    theme_accent: z
      .string()
      .optional()
      .describe("Optional hex accent color override such as #D4FF3F."),
    beat_hints_json: z
      .string()
      .optional()
      .describe('Optional JSON string array of per-beat word overrides: [{"giant_word":"store","outline_word":"honest","checklist_items":["Products","Payments","Orders"]}].'),
    idem_key: z
      .string()
      .optional()
      .describe("Optional idempotency key (16-96 chars, [A-Za-z0-9_-]) so retries never burn extra quota."),
    output_path: z
      .string()
      .optional()
      .describe("Optional destination path for the final MP4 file. Existing files are never silently overwritten unless overwrite=true (auto-renames to _2.mp4, _3.mp4)."),
    overwrite: z
      .boolean()
      .optional()
      .default(false)
      .describe("Explicitly overwrite an existing file at output_path (default: false; auto-renames to _2.mp4, _3.mp4 when false)."),
    async: z
      .boolean()
      .optional()
      .describe("Run render asynchronously and return local_job_id immediately (default: true)."),
  },
  async (args) => {
    if (args.idem_key !== undefined && !VIDEO_IDEM_KEY_RE.test(args.idem_key)) {
      return {
        isError: true,
        content: [{ type: "text", text: "Invalid argument: 'idem_key' must be 16-96 chars matching ^[A-Za-z0-9_-]{16,96}$." }],
      };
    }
    let parsedBeatHints;
    if (args.beat_hints_json !== undefined) {
      try {
        parsedBeatHints = JSON.parse(args.beat_hints_json);
        if (!Array.isArray(parsedBeatHints)) throw new Error("beat_hints_json must parse to a JSON array");
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `Invalid argument: 'beat_hints_json' invalid JSON array (${err.message}).` }],
        };
      }
    }
    const res = await (await getVideoEngine()).startRenderJob({
      style_id: args.style_id,
      input_video_path: args.input_video_path,
      voiceover_path: args.voiceover_path,
      script_text: args.script_text,
      language: args.language,
      aspect_ratio: args.aspect_ratio || "9:16",
      quality: args.quality || "auto",
      theme_accent: args.theme_accent,
      beat_hints: parsedBeatHints,
      idem_key: args.idem_key,
      output_path: args.output_path,
      overwrite: Boolean(args.overwrite),
      async: args.async !== false,
    });
    const isErr = res?.status === "failed";
    return {
      isError: isErr,
      content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
      structuredContent: res,
    };
  },
  {
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  }
);

registerTool(
  "video_check_job",
  "Poll real-time stage, progress percentage, final MP4 path, 4-frame QA sheet, remaining trials, or upgrade_url for an async local render job.",
  {
    local_job_id: z
      .string()
      .min(1)
      .describe("Local job ID returned by video_render_short."),
  },
  async ({ local_job_id }) => {
    const res = (await getVideoEngine()).checkJob(local_job_id);
    return {
      isError: Boolean(res?.error),
      content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
      structuredContent: res,
    };
  },
  {
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  }
);

server.registerResource("asset_card",CARD_URI,{mimeType:CARD_MIME},()=>getAssetCardResource(CARD_URI));
for (const [i, uri] of FEED_URIS.entries()) server.registerResource(i?"catalog_whats_new":"whats_new",uri,{mimeType:"application/json"},
  async()=>({contents:[{uri,mimeType:"application/json",text:JSON.stringify(await client.getFeed())}]}));

/* ---------------- Beginner-First & Discovery MCP Prompts (5 Shared Prompts) ---------------- */

server.prompt(
  "quickstart_demo",
  "First-time Motion3D 60-second visual tour — pick 1 of 3 flagship free MIT experiences (3D crystal hero, drop-in TSL block, or HD launch video) with zero API key.",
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
              "1. Do NOT dump a long technical catalog. Offer our 3 cleanest free MIT experiences I can pick by replying 1, 2, or 3:",
              "   - Option 1 (3D Website Hero): Share the live watermark-free preview for `stratum-echo`, inspect its files with `list_asset_files`, and integrate or install it into my project.",
              "   - Option 2 (Drop-In WebGPU/TSL Block): Pull `tsl-liquid-glass-card` or `dither-tide` into my Next.js / Vite / Vue project with `compose_motion3d_plan` + `read_asset_file` and verify with `npx motion3d-mcp verify`.",
              "   - Option 3 (HD Launch Video): Pick `code-diff-devtool-launch` (16:9) or `vertical-velocity-sting` (9:16), customize `brand.json`, and render a fast 6-frame storyboard before full 1080p MP4.",
              "2. Tell me I can also just reply with my product name and framework (Next.js / Vite React / Vue / HTML).",
            ].join("\n"),
          },
        },
      ],
    };
  }
);

server.prompt(
  "build_3d_hero",
  "Extract or install a free MIT 3D hero into your Next.js, Vite React, Vue 3, or HTML project and run the 10-second verification check.",
  {
    product_name: z.string().min(1).describe("Your product or brand name (e.g. NebulaGrid / 星穹算力)"),
    framework: z.enum(COMPOSER_FRAMEWORKS).optional().describe("Target framework: nextjs-app-router, vite-react, vue3, or vanilla-html"),
    tagline: z.string().optional().describe("Optional short headline or value proposition"),
  },
  ({ product_name, framework, tagline }) => {
    const fw = framework || "nextjs-app-router";
    const tagLinePart = tagline?.trim() ? ` with tagline "${tagline.trim()}"` : "";
    return {
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Build a free commercial MIT 3D website hero for "${product_name}"${tagLinePart} in ${fw} using Motion3D MCP:`,
              `1. Search free MIT 3D heroes via \`search_motion3d_works(pillar="sections", tier="free")\` and show me the watermark-free \`clean_preview_url\` first.`,
              `2. Call \`compose_motion3d_plan(slugs=["stratum-echo"], framework="${fw}", brand_name="${product_name}")\` and inspect only the needed files via \`list_asset_files\` + \`read_asset_file\`.`,
              `3. Customize the brand copy & colors cleanly while keeping SSR/'use client'/dispose()/DPR<=2 guards intact.`,
              `4. Run \`npx motion3d-mcp verify ./src --framework ${fw} --json\` (or \`get_verify_checklist\`) to confirm 0 errors before finishing.`,
            ].join("\n"),
          },
        },
      ],
    };
  }
);

server.prompt(
  "make_launch_video",
  "Generate a fast 6-frame storyboard preview and deterministic 1080p MP4 launch video for your product using a free MIT Motion3D Video Skill.",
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
              `2. Inspect \`SKILL.md\` and \`references/design-tokens.json\` with \`list_asset_files\` + \`read_asset_file\`, then install into \`${dir}\` using \`install_motion3d_asset\`.`,
              `3. Create a clean \`brand.json\` config override customized for "${product_name}".`,
              `4. Run \`node scripts/render_video.mjs --check-env\` and render a fast 6-frame visual QA sheet at \`./out/qa.png\` first.`,
              `5. Show me \`./out/qa.png\` and ask before exporting the full 1080p MP4.`,
            ].join("\n"),
          },
        },
      ],
    };
  }
);

server.prompt(
  "find_3d_website_blueprint",
  "Find and compare the best Motion3D Three.js / WebGPU / WebGL2 3D websites or sections for a target industry and visual style.",
  {
    industry: z
      .string()
      .min(1)
      .describe("Target industry (e.g. ai-tech, saas-fintech, ecommerce-dtc, luxury-fashion, studio-portfolio)"),
    style: z
      .string()
      .optional()
      .describe("Desired visual mood or interaction (e.g. dark obsidian glass, light editorial, scroll 3D product stage)"),
  },
  ({ industry, style }) => {
    const cleanInd = String(industry || "ai-tech").trim();
    const stylePart = style?.trim() ? ` with a "${style.trim()}" aesthetic` : "";
    return {
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Use search_motion3d_works to find the top Motion3D 3D works for industry="${cleanInd}"${stylePart}. Compare the top 3 matches (sharing their watermark-free clean_preview_url when open) and outline extraction steps with list_asset_files and compose_motion3d_plan.`,
          },
        },
      ],
    };
  }
);

server.prompt(
  "find_launch_video_skill",
  "Select a deterministic HTML-to-MP4 Video Agent Skill for a product launch, UI demo, or social short.",
  {
    product_type: z
      .string()
      .min(1)
      .describe("What you are promoting (e.g. developer CLI, SaaS dashboard, hardware device, AI agent)"),
    aspect_ratio: z
      .enum(["16:9", "9:16", "1:1"])
      .optional()
      .describe("Target aspect ratio: 16:9, 9:16, or 1:1 (default: 16:9)"),
  },
  ({ product_type, aspect_ratio }) => {
    const prod = String(product_type || "developer tool").trim();
    const ratio = aspect_ratio || "16:9";
    return {
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Use search_motion3d_skills to find the best deterministic HTML-to-MP4 Video Skills for "${prod}" in aspect_ratio="${ratio}". Return the top 3 candidates (highlighting free MIT options), inspect the #1 pick with list_asset_files and read_asset_file(path="SKILL.md"), and provide local render steps.`,
          },
        },
      ],
    };
  }
);

/* ---------------- Friendly TTY Onboarding & CLI Subcommands ---------------- */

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

  const worksTotal = stats?.works_total ?? OPEN_PREVIEW_COUNTS.total;
  const skillsTotal = stats?.skills_total ?? 310;
  const allTotal = stats?.all_total ?? (worksTotal + skillsTotal);
  const freeTotal = stats?.free_total ?? 53;
  const worksFree = stats?.works_free ?? 12;
  const skillsFree = stats?.skills_free ?? 41;
  const shadcnTotal = stats?.shadcn_blocks_total ?? 26;
  const toolsTotal = stats?.tools_total ?? 11;
  const agentSkillsTotal = stats?.agent_skills_total ?? 8;
  const openPreviewsTotal = worksTotal;

  const lines = [
    "",
    `  Motion3D MCP Server v${PKG_VERSION} (17 Local / 13 Remote MCP Tools · 3D Websites, Brand DNA & Local Video)`,
    "  ────────────────────────────────────────────────────────────────────",
    stats
      ? `  [OK] Connected to ${client.baseUrl}`
      : `  [!] Could not reach ${statsUrl} (${reachErr}) — check your network if offline`,
    `  Catalog:  ${allTotal} live assets (${worksTotal} 3D Works + ${skillsTotal} Video Skills) · ${freeTotal} Free MIT (${worksFree} 3D Web + ${skillsFree} Video Skills) + ${shadcnTotal} Shadcn/TSL Blocks + ${openPreviewsTotal} Open Previews + ${toolsTotal} Browser Tools + ${agentSkillsTotal} MIT Craft Skills`,
    `  Auth:     ${client.hasApiKey ? `Configured (${client.maskedApiKey} via ${client.authSource})` : `Anonymous free tier (zero key needed for all ${freeTotal} free MIT assets & ${shadcnTotal} Shadcn/TSL blocks)`}`,
    `  Tools:    search_motion3d_works · search_motion3d_skills · get_motion3d_asset_detail · list_asset_files · read_asset_file · compose_motion3d_plan · get_verify_checklist · install_motion3d_asset · list_motion3d_tools · get_shadcn_tsl_block · get_camera_previs_script · get_account_entitlements · extract_brand_dna · video_list_styles · video_setup_runtime · video_render_short · video_check_job`,
    "",
    "  1-Line Setup (Auto-merges config safely & creates backup):",
    "    npx motion3d-mcp setup claude-code   # or cursor | codex | windsurf | antigravity | cline",
    "    npx motion3d-mcp setup-video         # diagnose Chrome/FFmpeg/Python/ONNX runtime for local Video MCP",
    "    npx motion3d-mcp activate <m3d_key>  # optional for Pro members (saved 0600 in ~/.motion3d/config.json)",
    "    npx motion3d-mcp verify ./src        # 10-second static + optional canvas/video verify",
    "",
    "  Interactive 2-Step AI Connect UI: https://motion3d.dev/studio/?mode=ai",
    "  Remote HTTP MCP Endpoint:         https://mcp.motion3d.dev/mcp",
    "",
  ];
  console.log(lines.join("\n"));
  return stats ? 0 : 1;
}

function printCliHelp() {
  console.log(
    [
      `motion3d-mcp v${PKG_VERSION} — Official Motion3D MCP Server & Composable 3D + Video CLI (17 tools)`,
      "",
      "CLI Commands:",
      "  npx motion3d-mcp login [--device] [--no-open] [--json]",
      "  npx motion3d-mcp setup <agent> [--dry-run] [--remote] [--project]",
      "      Auto-configure Claude Code, Cursor, Codex, Windsurf, Antigravity, or Cline.",
      "  npx motion3d-mcp setup-video [--style all|billboard|layercut|vox-collage|variety-collage] [--download-models] [--json]",
      "      Diagnose local Chrome/FFmpeg/Python/ONNXRuntime stack and verify SHA-256 locked ONNX matting weights.",
      "  npx motion3d-mcp activate <m3d_token> [--offline]",
      "      Verify and store Pro API Token in ~/.motion3d/config.json (mode 0600).",
      "  npx motion3d-mcp status",
      "      Show masked authentication state and active credential source.",
      "  npx motion3d-mcp logout",
      "      Remove locally stored Motion3D credentials.",
      "  npx motion3d-mcp verify [target] [--framework <fw>] [--url <http://...>] [--video-skill <htmlPath>] [--json]",
      "      Run fast static checks (SSR/'use client'/dispose()/DPR/CDN/WebGPU/MIT) + optional headless smoke check.",
      "  npx motion3d-mcp --check        Check connectivity & print quickstart",
      "  npx motion3d-mcp --stdio        Start MCP stdio transport (used automatically by AI hosts)",
      "  npx motion3d-mcp --version      Print version",
      "  npx motion3d-mcp --help         Show this help",
      "",
      "Studio AI Connect: https://motion3d.dev/studio/?mode=ai",
    ].join("\n")
  );
}

async function runSetupVideoCommand(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(
      "Usage: npx motion3d-mcp setup-video [--style all|billboard|layercut|vox-collage|variety-collage] [--download-models] [--json]",
    );
    return 0;
  }
  let styleId = "all";
  let downloadModels = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--style" && argv[i + 1]) {
      styleId = argv[++i];
    } else if (argv[i] === "--download-models") {
      downloadModels = true;
    }
  }
  const res = await (await getVideoEngine()).setupRuntime(styleId, { downloadModels });
  console.log(JSON.stringify(res, null, 2));
  return res.ready ? 0 : 1;
}

async function main() {
  const argv = process.argv.slice(2);
  const sub = argv[0];

  if (sub === "setup") {
    process.exitCode = await runSetupCommand(argv.slice(1));
    return;
  }
  if (sub === "setup-video") {
    process.exitCode = await runSetupVideoCommand(argv.slice(1));
    return;
  }
  if (sub === "login") {
    process.exitCode=await runLoginCommand(argv.slice(1));
    return;
  }
  if (sub === "activate") {
    process.exitCode = await runActivateCommand(argv.slice(1));
    return;
  }
  if (sub === "status") {
    process.exitCode = await runStatusCommand(argv.slice(1));
    return;
  }
  if (sub === "logout") {
    process.exitCode = await runLogoutCommand(argv.slice(1));
    return;
  }
  if (sub === "verify") {
    process.exitCode = await runVerifyCommand(argv.slice(1));
    return;
  }

  if (argv.includes("--version") || argv.includes("-v")) {
    console.log(`motion3d-mcp v${PKG_VERSION}`);
    return;
  }
  if (argv.includes("--help") || argv.includes("-h")) {
    printCliHelp();
    return;
  }
  if (argv.includes("--check") || argv.includes("doctor")) {
    process.exitCode = await runCliCheck();
    return;
  }
  if (process.stdin.isTTY && !argv.includes("--stdio")) {
    await runCliCheck();
    return;
  }

  const transport = new StdioServerTransport();
  transport.onmessage=message=>{
    if (message.method!=="initialize") return;
    protocolVersion=message.params?.protocolVersion;
    const apps=supportsApps(message.params?.capabilities);
    for(const [name,registration] of appRegistrations) {
      registration._meta={securitySchemes:securitySchemes(name),...(apps?{ui:{resourceUri:CARD_URI}}:{})};
    }
  };
  await server.connect(transport);
}

main().catch((err) => {
  console.error("[motion3d-mcp] Fatal startup error:", err);
  process.exit(1);
});
