/**
 * Motion3D Hosted Remote Streamable HTTP MCP Server (Cloudflare Worker)
 * ----------------------------------------------------------------------------
 * Zero-install remote MCP endpoint: https://mcp.motion3d.dev/mcp
 *
 * Implements MCP Streamable HTTP (2025-03-26 / 2024-11-05) over stateless Workers:
 *   - POST /mcp (and POST /)           JSON-RPC 2.0 requests & batches
 *   - DELETE /mcp                      Stateless session termination (204)
 *   - GET /mcp                         Server Card (JSON) / Landing Page (HTML) / 405 for SSE-only
 *   - GET /.well-known/mcp/server-card.json
 *   - GET /health                      Health & version probe
 *
 * Anonymous requests browse the entire live Taxonomy v2 catalog and obtain
 * signed download links for all permanently free MIT assets. Pro members may
 * optionally pass `Authorization: Bearer m3d_...` (or `X-Motion3D-Api-Key`),
 * which is forwarded strictly to same-origin https://motion3d.dev API calls.
 */

import { rankSearchCandidates } from "../../src/search.js";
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
} from "../../src/taxonomy.js";
import {
  SHADCN_BLOCK_FILTERS,
  TOOL_SUITES,
  fetchShadcnTslBlock,
  listMotion3DTools,
} from "../../src/tools-registry.js";
import {
  PREVIS_EASINGS,
  PREVIS_FORMATS,
  PREVIS_GROUPS,
  PREVIS_PASSES,
  getCameraPrevisScript,
} from "../../src/previs-scripts.js";

export const SERVER_NAME = "motion3d-mcp";
export const SERVER_TITLE = "Motion3D Remote MCP Server";
export const SERVER_VERSION = "2.1.0";
export const DEFAULT_UPSTREAM_ORIGIN = "https://motion3d.dev";
export const REMOTE_ENDPOINT_URL = "https://mcp.motion3d.dev/mcp";
const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_BODY_BYTES = 262144; // 256 KiB cap prevents unbounded buffering
const MAX_REDIRECTS = 5;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Accept, Authorization, Mcp-Session-Id, MCP-Protocol-Version, X-Motion3D-Api-Key",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, MCP-Protocol-Version",
  "Access-Control-Max-Age": "86400",
};

export function isSameOrigin(baseUrl, targetUrl) {
  try {
    const a = new URL(baseUrl);
    const b = new URL(targetUrl, a);
    return a.origin === b.origin;
  } catch {
    return false;
  }
}

function withMcpUtm(rawUrl, campaign = "remote_mcp") {
  if (!rawUrl || String(rawUrl).includes("utm_source=")) return rawUrl;
  const sep = String(rawUrl).includes("?") ? "&" : "?";
  return `${rawUrl}${sep}utm_source=mcp_remote&utm_medium=mcp_tool&utm_campaign=${encodeURIComponent(campaign)}`;
}

function extractApiKey(request) {
  const auth = request.headers.get("authorization") || "";
  if (/^Bearer\s+/i.test(auth)) {
    return auth.replace(/^Bearer\s+/i, "").trim();
  }
  return (request.headers.get("x-motion3d-api-key") || "").trim();
}

export class UpstreamApiError extends Error {
  constructor(message, { status = 500, code = "API_ERROR", payload = null } = {}) {
    super(message);
    this.name = "UpstreamApiError";
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

function createUpstreamClient({ baseUrl = DEFAULT_UPSTREAM_ORIGIN, apiKey = "", fetchImpl = fetch } = {}) {
  const origin = String(baseUrl).replace(/\/+$/, "");

  async function safeFetch(routePath, { accept = "application/json" } = {}) {
    let currentUrl = /^https?:\/\//i.test(routePath)
      ? routePath
      : `${origin}${routePath.startsWith("/") ? routePath : `/${routePath}`}`;

    let res = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      let parsed;
      try {
        parsed = new URL(currentUrl, origin);
      } catch {
        throw new UpstreamApiError(`Invalid URL: ${currentUrl}`, { status: 0, code: "INVALID_URL" });
      }
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        throw new UpstreamApiError(`Blocked unsafe protocol: ${parsed.protocol}`, { status: 0, code: "UNSAFE_PROTOCOL" });
      }
      currentUrl = parsed.toString();
      const sameOrigin = isSameOrigin(origin, currentUrl);

      const headers = {
        "User-Agent": `motion3d-remote-mcp/${SERVER_VERSION} (+https://mcp.motion3d.dev)`,
        "X-Motion3D-Client": "remote-mcp",
        Accept: accept,
      };
      if (sameOrigin && apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }

      const fetchInit = {
        method: "GET",
        redirect: "manual",
        headers,
      };
      // Cache anonymous catalog & registry GETs briefly at Cloudflare edge; never cache authenticated requests
      if (
        !apiKey &&
        sameOrigin &&
        (parsed.pathname === "/api/catalog" ||
          parsed.pathname === "/api/skills" ||
          parsed.pathname === "/llms.txt" ||
          parsed.pathname === "/r/registry.json" ||
          /^\/r\/[a-z0-9-_]+\.json$/i.test(parsed.pathname))
      ) {
        fetchInit.cf = { cacheEverything: true, cacheTtl: 60 };
      }

      try {
        res = await fetchImpl(currentUrl, fetchInit);
      } catch (err) {
        throw new UpstreamApiError(`Failed to reach Motion3D API: ${err?.message || String(err)}`, {
          status: 502,
          code: "NETWORK_ERROR",
        });
      }

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) break;
        if (hop === MAX_REDIRECTS) {
          throw new UpstreamApiError("Too many redirects from upstream API", {
            status: res.status,
            code: "TOO_MANY_REDIRECTS",
          });
        }
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }
      break;
    }

    return res;
  }

  async function requestJson(routePath) {
    const res = await safeFetch(routePath, { accept: "application/json" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data.error_en || data.error || `Motion3D API returned HTTP ${res.status}`;
      throw new UpstreamApiError(msg, {
        status: res.status,
        code: data.code || data.reason || `HTTP_${res.status}`,
        payload: data,
      });
    }
    return data;
  }

  async function requestText(routePath) {
    const res = await safeFetch(routePath, { accept: "text/plain, text/markdown, */*" });
    const text = await res.text();
    if (!res.ok) {
      throw new UpstreamApiError(`Motion3D returned HTTP ${res.status} for ${routePath}`, {
        status: res.status,
        code: `HTTP_${res.status}`,
      });
    }
    return text;
  }

  return {
    baseUrl: origin,
    getCatalog: () => requestJson("/api/catalog"),
    getSkillsCatalog: () => requestJson("/api/skills"),
    getWorkDetail: (slug) => requestJson(`/api/works/${encodeURIComponent(slug)}`),
    getSkillDetail: (slug) => requestJson(`/api/skills/${encodeURIComponent(slug)}`),
    getShadcnRegistry: () => requestJson("/r/registry.json"),
    getShadcnBlock: (name) => requestJson(`/r/${encodeURIComponent(name)}.json`),
    prepareInstall: (type, slug) => {
      const kind = type === "skill" ? "skill" : "work";
      return requestJson(`/api/download/${kind}/${encodeURIComponent(slug)}?format=json`);
    },
    getLlmsTxt: () => requestText("/llms.txt"),
  };
}

function formatToolError(err, baseUrl, action) {
  if (err instanceof UpstreamApiError) {
    const p = err.payload || {};
    const lines = [];
    if (err.code === "INVALID_API_KEY") {
      lines.push("Authentication failed (INVALID_API_KEY).");
      lines.push(err.message);
      lines.push(`Generate or rotate your personal API Token at ${withMcpUtm(`${baseUrl}/`, "auth_retry")} (Sign in -> Account -> API Token).`);
    } else if (err.code === "AUTH_REQUIRED" || err.code === "MEMBERSHIP_REQUIRED" || err.code === "UPGRADE_OR_BUY") {
      lines.push(`Access requires authorization (${err.code}).`);
      lines.push(err.message);
      if (p.asset_url) lines.push(`Asset preview: ${withMcpUtm(p.asset_url, "pro_gate")}`);
      lines.push(`Pricing & plans: ${withMcpUtm(p.upgrade_url || `${baseUrl}/plans/`, "pro_gate")}`);
      lines.push(`Pass header Authorization: Bearer m3d_... to this remote MCP endpoint, or use local stdio MCP with MOTION3D_API_KEY.`);
    } else if (err.code === "QUOTA_EXCEEDED") {
      lines.push("Daily/period quota reached (QUOTA_EXCEEDED).");
      lines.push(err.message);
      if (p.quota) lines.push(`Current quota: ${JSON.stringify(p.quota)}`);
      lines.push(`Manage membership: ${withMcpUtm(p.upgrade_url || `${baseUrl}/plans/`, "quota_gate")}`);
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
    content: [{ type: "text", text: `Unexpected error during ${action}: ${err?.message || String(err)}` }],
  };
}

export const TOOL_DEFINITIONS = [
  {
    name: "search_motion3d_works",
    title: "Search 3D Websites, Sections, Components & Shaders",
    description:
      "Search Motion3D's live Taxonomy v2.1 catalog of original 3D websites, drop-in hero/scroll sections, interactive 3D UI components, and WebGPU/TSL & WebGL2/GLSL shaders (Three.js, WebGPU, TSL, WebGL2, GSAP) by keyword (EN or ZH), pillar, 15 subcategories, 8 business industries, 9 capabilities (incl. webgpu-tsl, soft-body-cloth, gaussian-splatting), renderer (webgpu-tsl | webgl2), theme, delivery channel, difficulty, or tier.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Free-text search across title, description, tags, capabilities, renderer, and tech stack (EN or ZH)" },
        pillar: { type: "string", enum: WEB_PILLARS, description: "Taxonomy v2.1 web pillar: websites, sections, components, or scenes-shaders" },
        category: {
          type: "string",
          description:
            "Subcategory: full-website, ecommerce-store, portfolio-studio, scroll-film, hero-section, scroll-section, product-stage, interactive-footer, 3d-ui, micro-interaction, navigation-layout, data-hud, 3d-scene, webgl-shader, ambient-background",
        },
        industry: {
          type: "string",
          description:
            "Industry: ai-tech, saas-fintech, ecommerce-dtc, luxury-fashion, studio-portfolio, architecture-travel, automotive-hardware, culture-food-media",
        },
        capability: {
          type: "string",
          description:
            "Capability: 3d-object, scroll-choreography, cursor-physics, configurator-cart, live-controller, audio-reactive, webgpu-tsl, soft-body-cloth, gaussian-splatting",
        },
        interaction: { type: "string", description: "Legacy alias for capability; automatically normalized" },
        renderer: { type: "string", enum: RENDERERS, description: "Graphics renderer filter: webgpu-tsl or webgl2" },
        theme: { type: "string", description: "Visual theme: dark, light, or editorial-color" },
        delivery: { type: "string", description: "Delivery channel: free-mit, pro, single-buy, mcp, shadcn" },
        difficulty: { type: "string", description: "Complexity tier: beginner, intermediate, advanced" },
        tier: { type: "string", enum: ["all", "free", "featured", "standard"], default: "all", description: "Access tier filter (default: all)" },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 12, description: "Maximum results to return (1-50, default: 12)" },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: "search_motion3d_skills",
    title: "Search Deterministic HTML-to-MP4 Video Agent Skills",
    description:
      "Search Motion3D's live catalog of deterministic HTML-to-MP4 Visual Video Agent Skills (SKILL.md + shot grammar + 3 palettes + seek(t) Playwright + FFmpeg local 1080p MP4 renderer) by skill_group, category, difficulty, keyword (EN or ZH), access tier, delivery, or aspect ratio.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Free-text search across skill name, tagline, tags, skill_group, and category (EN or ZH)" },
        skill_group: {
          type: "string",
          enum: SKILL_GROUPS,
          description: "Skill group: commercial (launch-film, ui-demo, brand-ident, social-short) or editorial-craft (explainer, motion-craft, shot-pack)",
        },
        category: { type: "string", description: "Category: launch-film, ui-demo, brand-ident, social-short, explainer, motion-craft, shot-pack" },
        access: { type: "string", enum: ["all", "free", "pro"], default: "all", description: "Access level: all, free, or pro (default: all)" },
        aspect_ratio: { type: "string", description: "Aspect ratio filter, e.g. 16:9, 9:16, 1:1" },
        difficulty: { type: "string", description: "Complexity tier: beginner, intermediate, advanced" },
        delivery: { type: "string", description: "Delivery channel: free-mit, pro, mcp, npx-skills" },
        limit: { type: "integer", minimum: 1, maximum: 100, default: 15, description: "Maximum results to return (1-100, default: 15)" },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: "get_motion3d_asset_detail",
    title: "Get Motion3D Asset Detail",
    description:
      "Get full Taxonomy v2 specifications for a single Motion3D 3D web blueprint or Visual Video Agent Skill, including pillar, category, industry, capabilities, delivery channels, tech stack, palettes, file list, canonical URLs, and current entitlement.",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", minLength: 1, description: "Asset slug from search_motion3d_works or search_motion3d_skills" },
        type: { type: "string", enum: ["auto", "work", "skill"], default: "auto", description: "Asset type: auto, work, or skill (default: auto)" },
      },
      required: ["slug"],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: "get_motion3d_install_package",
    title: "Get Install Commands & Signed Package Link",
    description:
      "Retrieve ready-to-run installation commands (npx shadcn, npx skills add, claude mcp add, curl/unzip) and a signed 120-second ZIP download manifest for any free MIT Motion3D asset anonymously, or any Pro asset when Authorization: Bearer m3d_... is provided.",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", minLength: 1, description: "Asset slug to install" },
        type: { type: "string", enum: ["auto", "work", "skill"], default: "auto", description: "Asset type: auto, work, or skill (default: auto)" },
      },
      required: ["slug"],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  {
    name: "list_motion3d_tools",
    title: "List 11 Free Browser-Local Motion3D 3D Tools",
    description:
      "List all 11 zero-login, 100% browser-local Motion3D free 3D tools — including 3D Camera Pre-vis Generator (zero-drop 24fps Clean Clay / Depth / Normal MP4 & ComfyUI scripts for Seedance & Kling), 4K Cinema Recorder (WebCodecs VP9/H.264 + 4x/8x motion blur), Neural Cloth & Soft-Body Hero Lab, 3DGS Bubble Portal Hero Builder, AI 3D to 1MB WebGPU Studio & GLB Compressor (.bake radiosity), 3D Product Configurator Builder, Shopify 3D Embed Generator, 3D E-Commerce TCO Calculator, WebGL Hero Generator, 3D Showcase Mockup, and VFX Flipbook Generator. Zero API key required.",
    inputSchema: {
      type: "object",
      properties: {
        suite: {
          type: "string",
          enum: TOOL_SUITES,
          default: "all",
          description: "Tool suite filter: all (11 tools), ecommerce (4 tools), or webgpu-vfx (7 tools). Default: all",
        },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "get_shadcn_tsl_block",
    title: "List or Fetch @motion3d Shadcn & WebGPU/TSL Blocks",
    description:
      "List all live free MIT @motion3d Shadcn Registry blocks (26 blocks including 14 WebGPU + TSL studio blocks) from /r/registry.json, or fetch a specific block's exact `npx shadcn@latest add @motion3d/<name>` CLI command, tech stack, WebGPU/WebGL2 fallback notes, and full drop-in React TSX component source from /r/<name>.json. Zero API key required.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Optional block slug (e.g. 'dither-tide' or '@motion3d/tsl-neural-cloth'). Omit to list all live blocks from /r/registry.json.",
        },
        filter: {
          type: "string",
          enum: SHADCN_BLOCK_FILTERS,
          default: "all",
          description: "Optional filter when listing: all, tsl (WebGPU + TSL blocks), or works (3D web work blocks). Default: all",
        },
        include_code: {
          type: "boolean",
          description: "Include full React TSX component source code. Defaults to false when listing, and true when fetching a specific 'name'.",
        },
      },
      additionalProperties: false,
    },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    {
      name: "get_camera_previs_script",
      title: "Search & Generate ComfyUI Three.js r180+ Camera Pre-vis Scripts",
      description:
        "Search Motion3D's 18 collision-free cinema camera pre-vis trajectories or retrieve a runnable ComfyUI-compatible pure Three.js r180+ script with anti-bleed Clean Clay, Linear Depth, or View Normal passes + Seedance/Kling prompts. Zero API key required.",
      inputSchema: {
        type: "object",
        properties: {
          preset: { type: "string", description: "Camera preset id (e.g. 'low-drone-flythrough', 'shoulder-reveal', 'product-360-macro', 'hitchcock-dolly-zoom'). Omit to search/list all 18." },
          query: { type: "string", description: "Search keyword (EN or ZH) when listing presets." },
          group: { type: "string", enum: PREVIS_GROUPS, default: "all", description: "Preset category filter." },
          scene: { type: "string", default: "shibuya-crossing", description: "Graybox scene calibration." },
          pass: { type: "string", enum: PREVIS_PASSES, default: "clay", description: "Anti-bleed pass: clay, depth, normal, or wireframe." },
          duration: { type: "number", minimum: 2, maximum: 20, default: 8, description: "Shot duration in seconds." },
          fps: { type: "integer", default: 24, description: "Frame rate (24 or 30)." },
          focal_mm: { type: "number", minimum: 14, maximum: 135, description: "Optional 35mm focal length override (defaults to preset lens)." },
          easing: { type: "string", enum: PREVIS_EASINGS, default: "cinema-smooth", description: "Easing cadence." },
          aspect: { type: "string", enum: ["16:9", "1080p", "9:16", "1:1"], default: "16:9", description: "Output aspect ratio." },
          format: { type: "string", enum: PREVIS_FORMATS, default: "comfyui-node", description: "Script format: comfyui-node (paste-ready, zero top-level export) or esm." },
          normal_space: { type: "string", enum: ["view", "world"], default: "view", description: "Normal space: view or world." },
        },
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
  ];

export const RESOURCE_DEFINITIONS = [
  {
    uri: "motion3d://catalog/summary",
    name: "Motion3D Live Catalog Summary (llms.txt)",
    description: "Live Taxonomy v2 overview, pricing tiers, MCP & CLI commands, and catalog counts directly from motion3d.dev/llms.txt.",
    mimeType: "text/markdown",
  },
  {
    uri: "motion3d://catalog/free",
    name: "Motion3D Permanently Free MIT Assets",
    description: "Live JSON directory of all permanently free MIT commercial 3D web blueprints and free deterministic Video Skills.",
    mimeType: "application/json",
  },
];

export const PROMPT_DEFINITIONS = [
  {
    name: "quickstart_demo",
    description:
      "First-time Motion3D 60-second visual tour — lets a new user pick 1 of 3 flagship free MIT visual demos (3D crystal hero, 3D hardware cutaway film, or 3D voxel galaxy reel) with zero API key.",
    arguments: [
      {
        name: "language",
        description: "Preferred response language: zh (Chinese) or en (English). Auto-matches the user if omitted.",
        required: false,
      },
    ],
  },
  {
    name: "build_3d_hero",
    description: "Find and prepare a free MIT commercial 3D website hero customized for your product in ~1 minute.",
    arguments: [
      { name: "product_name", description: "Your product or brand name (e.g. NebulaGrid / 星穹算力)", required: true },
      { name: "tagline", description: "Optional short headline or value proposition", required: false },
    ],
  },
  {
    name: "make_launch_video",
    description: "Select a free MIT deterministic HTML-to-MP4 launch video skill and outline the fast 6-frame QA storyboard + 1080p MP4 workflow for your product.",
    arguments: [
      { name: "product_name", description: "Your product or app name (e.g. LightYear / 光年笔记)", required: true },
      { name: "aspect_ratio", description: "Video format: 16:9 (widescreen launch) or 9:16 (Reels/TikTok/Shorts). Default: 16:9", required: false },
    ],
  },
  {
    name: "find_3d_website_blueprint",
    description: "Find and compare the best Motion3D Three.js / WebGL2 3D website, section, or shader blueprint for a target industry and visual aesthetic.",
    arguments: [
      { name: "industry", description: "Target industry (e.g. ai-tech, saas-fintech, ecommerce-dtc, luxury-fashion, studio-portfolio)", required: true },
      { name: "style", description: "Desired visual mood or interaction (e.g. dark obsidian glass, light editorial, scroll 3D product stage)", required: false },
    ],
  },
  {
    name: "find_launch_video_skill",
    description: "Select a deterministic HTML-to-MP4 Video Agent Skill (Playwright/CDP seek(t) + FFmpeg) for a product launch, UI demo, or social short.",
    arguments: [
      { name: "product_type", description: "What you are promoting (e.g. developer CLI, SaaS dashboard, hardware device, AI agent)", required: true },
      { name: "aspect_ratio", description: "Target aspect ratio: 16:9, 9:16, or 1:1 (default: 16:9)", required: false },
    ],
  },
];

async function resolveAssetType(client, slug, requestedType = "auto") {
  if (requestedType === "work" || requestedType === "skill") return requestedType;
  const cat = await client.getCatalog();
  if ((cat.skills || []).some((s) => s.slug === slug)) return "skill";
  if ((cat.items || []).some((w) => w.slug === slug)) return "work";
  return null;
}

async function handleToolCall(client, name, rawArgs = {}) {
  const args = rawArgs && typeof rawArgs === "object" ? rawArgs : {};
  const origin = client.baseUrl;

  try {
    if (name === "search_motion3d_works") {
      const limit = Math.min(50, Math.max(1, Number(args.limit) || 12));
      const cat = await client.getCatalog();
      const allItems = Array.isArray(cat.items) ? cat.items : [];
      const { items: preFiltered, appliedFilters, aliasMappings } = filterWorks(allItems, {
        pillar: args.pillar,
        category: args.category,
        industry: args.industry,
        capability: args.capability,
        interaction: args.interaction,
        renderer: args.renderer,
        theme: args.theme,
        delivery: args.delivery,
        difficulty: args.difficulty,
        tier: args.tier || "all",
      });

      const { items: filtered, mode: searchMode } = rankSearchCandidates(
        preFiltered,
        args.query,
        (it) => [it.slug, it.title_en, it.title_zh, it.one_liner_en, it.one_liner_zh],
        (it) => {
          const d = deriveWorkV2Fields(it);
          return [
            d.pillar, d.pillar_en, d.pillar_zh, d.category,
            it.category_en, it.category_zh, it.legacy_category,
            d.industry, it.industry_key, it.industry_en, it.industry_zh,
            it.industry_group_en, it.industry_group_zh,
            d.renderer, d.theme, d.difficulty,
            ...d.capabilities, ...d.delivery,
            ...(it.tags || []), ...(it.tech_stack || []), ...(it.interactions || []),
          ];
        }
      );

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
          ...(it.tier === "free" ? { shadcn_install: `npx shadcn@latest add @motion3d/${it.slug}` } : {}),
        };
      });

      const websitesCount = allItems.filter((x) => deriveWorkV2Fields(x).pillar === "websites").length;
      const freeWorks = allItems.filter((x) => x.tier === "free");
      const freeSampleSlugs = freeWorks.slice(0, 6).map((x) => x.slug).join(", ");
      const zeroResultHint =
        filtered.length === 0
          ? appliedFilters.pillar === "websites" && appliedFilters.tier === "free"
            ? `No free multi-section 3D websites matched in this catalog slice. Browse all ${freeWorks.length} permanently free MIT 3D works across pillars${freeSampleSlugs ? ` (e.g. ${freeSampleSlugs})` : ""}, omit tier='free' to browse all ${websitesCount} Pro 3D websites, or call get_shadcn_tsl_block to inspect all 20 free MIT @motion3d Shadcn & WebGPU/TSL blocks.`
            : "No works matched all filters. Try removing one filter or using broader keywords."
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
      return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
    }

    if (name === "search_motion3d_skills") {
      const limit = Math.min(100, Math.max(1, Number(args.limit) || 15));
      const data = await client.getSkillsCatalog();
      const allSkills = Array.isArray(data.skills) ? data.skills : [];
      const { skills: preFiltered, appliedFilters, aliasMappings } = filterSkills(allSkills, {
        skill_group: args.skill_group,
        category: args.category,
        access: args.access || "all",
        aspect_ratio: args.aspect_ratio,
        difficulty: args.difficulty,
        delivery: args.delivery,
      });

      const { items: filtered, mode: searchMode } = rankSearchCandidates(
        preFiltered,
        args.query,
        (sk) => [sk.slug, sk.name_en, sk.name_zh, sk.tagline_en, sk.tagline_zh],
        (sk) => {
          const d = deriveSkillV2Fields(sk);
          return [
            d.pillar, d.skill_domain, d.skill_group, d.skill_group_en, d.skill_group_zh,
            d.difficulty, ...d.delivery,
            sk.category, sk.category_en, sk.category_zh, sk.aspect_ratio,
            ...(sk.tags || []), ...(sk.compatible_agents || []), ...(sk.render_engines || []),
          ];
        }
      );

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
        ...(filtered.length === 0
          ? { hint: "No Video Skills matched all filters. Try relaxing aspect_ratio, skill_group, or access='free'." }
          : {}),
        skills: results,
      };
      return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
    }

    if (name === "get_motion3d_asset_detail") {
      const slug = String(args.slug || "").trim();
      if (!slug) {
        return { isError: true, content: [{ type: "text", text: "Missing required parameter: slug" }] };
      }
      const resolved = await resolveAssetType(client, slug, args.type || "auto");
      if (!resolved) {
        return {
          isError: true,
          content: [{ type: "text", text: `Asset "${slug}" was not found in Motion3D's live catalog. Call search_motion3d_works or search_motion3d_skills to find valid slugs.` }],
        };
      }
      if (resolved === "skill") {
        const d = await client.getSkillDetail(slug);
        return { content: [{ type: "text", text: JSON.stringify(formatSkillDetail(d, origin, withMcpUtm), null, 2) }] };
      }
      const d = await client.getWorkDetail(slug);
      return { content: [{ type: "text", text: JSON.stringify(formatWorkDetail(d, origin, withMcpUtm), null, 2) }] };
    }

    if (name === "get_motion3d_install_package") {
      const slug = String(args.slug || "").trim();
      if (!slug) {
        return { isError: true, content: [{ type: "text", text: "Missing required parameter: slug" }] };
      }
      const resolved = await resolveAssetType(client, slug, args.type || "auto");
      if (!resolved) {
        return {
          isError: true,
          content: [{ type: "text", text: `Asset "${slug}" was not found in Motion3D's live catalog.` }],
        };
      }
      const manifest = await client.prepareInstall(resolved, slug);
      const downloadUrl = manifest.download_url
        ? (/^https?:\/\//i.test(manifest.download_url) ? manifest.download_url : `${origin}${manifest.download_url}`)
        : null;
      const defaultDir = resolved === "skill" ? `.agents/skills/${slug}` : `motion3d-${slug}`;

      const installCommands = {
        ...(resolved === "work" && manifest.is_free
          ? { shadcn_cli: `npx shadcn@latest add ${origin}/r/${slug}.json` }
          : {}),
        ...(resolved === "skill"
          ? { npx_skills_bundle: `npx skills add maomyu/motion3d-skills` }
          : {}),
        local_mcp_auto_extract: `claude mcp add motion3d -- npx -y motion3d-mcp`,
        ...(downloadUrl
          ? {
              curl_and_unzip: `mkdir -p "${defaultDir}" && curl -fsSL "${downloadUrl}" -o "/tmp/${slug}.zip" && unzip -o "/tmp/${slug}.zip" -d "${defaultDir}"`,
            }
          : {}),
      };

      const payload = {
        ok: true,
        type: resolved,
        slug,
        name_en: manifest.name_en,
        name_zh: manifest.name_zh,
        is_free: Boolean(manifest.is_free),
        access_reason: manifest.access_reason,
        download_url: downloadUrl,
        download_url_ttl_seconds: 120,
        quota: manifest.quota || null,
        asset_url: manifest.asset_url || withMcpUtm(`${origin}/${resolved === "skill" ? "skills" : "works"}/${slug}/`, "install"),
        install_commands: installCommands,
        next_steps:
          resolved === "skill"
            ? [
                `Download and extract into ${defaultDir}, then read SKILL.md and references/shot-grammar.md.`,
                `Create brand.json with your brand copy and palette, then run node scripts/render_video.mjs references/starter-template.html --config brand.json --qa-sheet out/qa.png`,
                `Render deterministic 1080p MP4 locally at $0/render: node scripts/render_video.mjs references/starter-template.html --config brand.json --out out/${slug}.mp4`,
              ]
            : [
                `Download and extract into ${defaultDir}, or install directly with npx shadcn@latest add ${origin}/r/${slug}.json (free MIT works).`,
                `Preview over local HTTP (ES modules & GLSL shaders require HTTP): npx serve "${defaultDir}"`,
                `Read PROMPT-EN.txt / GUIDE-ZH.md inside the package to customize copy, logo, and theme tokens.`,
              ],
      };
      return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
    }

    if (name === "list_motion3d_tools") {
      const payload = listMotion3DTools({
        suite: args.suite || "all",
        origin,
        withUtm: withMcpUtm,
      });
      return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
    }

    if (name === "get_shadcn_tsl_block") {
      const res = await fetchShadcnTslBlock({
        client,
        name: args.name,
        filter: args.filter || "all",
        include_code: args.include_code,
        origin,
        withUtm: withMcpUtm,
      });
      if (res.isError) {
        return { isError: true, content: [{ type: "text", text: res.text }] };
      }
      return { content: [{ type: "text", text: JSON.stringify(res.payload, null, 2) }] };
    }

    if (name === "get_camera_previs_script") {
      const res = getCameraPrevisScript({
        preset: args.preset,
        query: args.query,
        group: args.group || "all",
        scene: args.scene || "shibuya-crossing",
        pass: args.pass || "clay",
        duration: args.duration,
        fps: args.fps,
        focal_mm: args.focal_mm,
        easing: args.easing || "cinema-smooth",
        aspect: args.aspect || "16:9",
        format: args.format || "comfyui-node",
        normal_space: args.normal_space || "view",
        origin,
        withUtm: withMcpUtm,
      });
      if (res.isError) {
        return { isError: true, content: [{ type: "text", text: res.text }] };
      }
      return { content: [{ type: "text", text: JSON.stringify(res.payload, null, 2) }] };
    }

    return { isError: true, content: [{ type: "text", text: `Unknown tool: ${name}` }] };
  } catch (err) {
    return formatToolError(err, origin, name);
  }
}

async function handleResourceRead(client, uri) {
  if (uri === "motion3d://catalog/summary") {
    const text = await client.getLlmsTxt();
    return {
      contents: [{ uri, mimeType: "text/markdown", text }],
    };
  }
  if (uri === "motion3d://catalog/free") {
    const [cat, skData] = await Promise.all([client.getCatalog(), client.getSkillsCatalog()]);
    const freeWorks = (cat.items || [])
      .filter((w) => w.tier === "free")
      .map((w) => ({
        slug: w.slug,
        title_en: w.title_en,
        pillar: deriveWorkV2Fields(w).pillar,
        category: deriveWorkV2Fields(w).category,
        page_url: `${client.baseUrl}/works/${w.slug}/`,
        shadcn_install: `npx shadcn@latest add ${client.baseUrl}/r/${w.slug}.json`,
      }));
    const freeSkills = (skData.skills || [])
      .filter((s) => s.access_level === "free" || s.tier === "free")
      .map((s) => ({
        slug: s.slug,
        name_en: s.name_en,
        category: s.category,
        aspect_ratio: s.aspect_ratio || "16:9",
        page_url: `${client.baseUrl}/skills/${s.slug}/`,
      }));
    return {
      contents: [
        {
          uri,
          mimeType: "application/json",
          text: JSON.stringify(
            {
              license: "Free MIT commercial starter tier (zero attribution required)",
              free_works_count: freeWorks.length,
              free_skills_count: freeSkills.length,
              free_works: freeWorks,
              free_skills: freeSkills,
            },
            null,
            2
          ),
        },
      ],
    };
  }
  const err = new Error(`Resource not found: ${uri}`);
  err.jsonRpcCode = -32002;
  throw err;
}

function handlePromptGet(name, args = {}) {
  if (name === "quickstart_demo") {
    const lang = String(args?.language || "").toLowerCase();
    const langHint =
      lang === "zh"
        ? "Reply in friendly, jargon-free Simplified Chinese."
        : lang === "en"
          ? "Reply in friendly, jargon-free English."
          : "Match the user's language (default to Simplified Chinese if the user writes in Chinese, otherwise English) and avoid technical jargon.";
    return {
      description: "First-time Motion3D 60-second visual tour across our 3 flagship free MIT demos.",
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `I just connected Motion3D Remote MCP and want to experience a real visual result within 60 seconds (free MIT only, zero API key). ${langHint}`,
              "",
              "Please guide me step by step:",
              "1. Do NOT dump a long technical catalog. Offer our 3 most visually jaw-dropping free MIT experiences I can pick by replying 1, 2, or 3:",
              "   - Option 1 (3D Website Hero): Abyssal 60fps Three.js 3D crystal hero with live point-cloud sphere (`stratum-echo`).",
              "   - Option 2 (3D Hardware Cutaway Film): Aerospace-grade 16:9 3D exploded engine cutaway video skill (`turbine-cutaway-exploded-view`).",
              "   - Option 3 (3D Voxel Galaxy Film): Cinema-grade procedural 3D voxel terrain wave & particle galaxy reel (`voxel-terrain-galaxy-reel`).",
              "2. Tell me I can also reply with my own product name (e.g. 'NebulaGrid' or '星穹算力').",
              "3. As soon as I pick an option, call `get_motion3d_asset_detail` and `get_motion3d_install_package` to return the live preview link, signed free ZIP link, and 1-line install command (`npx shadcn@latest add` or local `npx -y motion3d-mcp` / `npx skills add maomyu/motion3d-skills`).",
            ].join("\n"),
          },
        },
      ],
    };
  }
  if (name === "build_3d_hero") {
    const productName = String(args?.product_name || "NebulaGrid").trim() || "NebulaGrid";
    const tagline = args?.tagline ? ` with tagline "${String(args.tagline).trim()}"` : "";
    return {
      description: `Find and prepare a free MIT commercial 3D website hero for ${productName}.`,
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Help me build a free commercial MIT 3D website hero for "${productName}"${tagline} using Motion3D MCP:`,
              `1. Call \`search_motion3d_works(pillar="sections", tier="free")\` (default to \`stratum-echo\` if dark tech fits, or mention free WebGL shaders like \`dither-tide\`).`,
              `2. Call \`get_motion3d_install_package\` to fetch the signed free MIT ZIP download link and \`npx shadcn@latest add\` command.`,
              `3. Provide the customized headline, subcopy, CTA copy, and exact local preview command (\`npx serve ./hero\`, reminding me NOT to double-click \`index.html\`).`,
            ].join("\n"),
          },
        },
      ],
    };
  }
  if (name === "make_launch_video") {
    const productName = String(args?.product_name || "LightYear").trim() || "LightYear";
    const ratio = String(args?.aspect_ratio || "16:9") === "9:16" ? "9:16" : "16:9";
    const suggestedSlug = ratio === "9:16" ? "vertical-velocity-sting" : "code-diff-devtool-launch";
    return {
      description: `Select and plan a free MIT ${ratio} HTML-to-MP4 launch video for ${productName}.`,
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Plan a free MIT ${ratio} product launch video for "${productName}" using Motion3D MCP:`,
              `1. Call \`search_motion3d_skills(aspect_ratio="${ratio}", access="free")\` (e.g. \`${suggestedSlug}\`).`,
              `2. Call \`get_motion3d_asset_detail\` and \`get_motion3d_install_package\` for the #1 pick.`,
              `3. Draft a clean \`brand.json\` override for "${productName}" and give the 1-line zero-Python \`node scripts/render_video.mjs --check-env\` + fast 6-frame \`--qa-sheet ./out/qa.png\` + 1080p MP4 render commands (noting local MP4 exports are silent visual masters by default).`,
            ].join("\n"),
          },
        },
      ],
    };
  }
  if (name === "find_3d_website_blueprint") {
    const industry = String(args?.industry || "ai-tech");
    const style = args?.style ? ` with a "${args.style}" aesthetic` : "";
    return {
      description: `Find the best Motion3D 3D website, section, component, or shader blueprint for ${industry}.`,
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Use search_motion3d_works to find the top Motion3D 3D web blueprints for industry="${industry}"${style}. Compare the top 3 matches (including any free MIT options) with live preview URLs, tech stacks, capabilities, and installation steps via get_motion3d_install_package.`,
          },
        },
      ],
    };
  }
  if (name === "find_launch_video_skill") {
    const productType = String(args?.product_type || "developer tool");
    const aspectRatio = String(args?.aspect_ratio || "16:9");
    return {
      description: `Select a deterministic HTML-to-MP4 Motion3D Video Agent Skill for ${productType} (${aspectRatio}).`,
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Use search_motion3d_skills to find the best deterministic HTML-to-MP4 Video Agent Skills for "${productType}" in aspect_ratio="${aspectRatio}". Return the top 3 candidates (highlighting free options), then inspect the #1 pick with get_motion3d_asset_detail and provide local render steps.`,
          },
        },
      ],
    };
  }
  const err = new Error(`Prompt not found: ${name}`);
  err.jsonRpcCode = -32602;
  throw err;
}

function jsonRpcResult(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function jsonRpcError(id, code, message, data) {
  return {
    jsonrpc: "2.0",
    id: id === undefined ? null : id,
    error: { code, message, ...(data !== undefined ? { data } : {}) },
  };
}

async function dispatchJsonRpcMessage(msg, client) {
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return jsonRpcError(msg?.id, -32600, "Invalid Request: expected JSON-RPC 2.0 object with string method.");
  }

  const isNotification = msg.id === undefined;
  const { method, params = {} } = msg;

  // Notifications must not produce a JSON-RPC response object
  if (method === "notifications/initialized" || method === "notifications/cancelled" || method.startsWith("notifications/")) {
    return null;
  }
  if (isNotification) {
    return null;
  }

  try {
    if (method === "initialize") {
      const requested = typeof params?.protocolVersion === "string" ? params.protocolVersion : "";
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
        ? requested
        : "2025-03-26";
      return jsonRpcResult(msg.id, {
        protocolVersion,
        capabilities: {
          tools: { listChanged: false },
          resources: { subscribe: false, listChanged: false },
          prompts: { listChanged: false },
        },
        serverInfo: {
          name: SERVER_NAME,
          title: SERVER_TITLE,
          version: SERVER_VERSION,
          websiteUrl: "https://motion3d.dev/mcp/",
        },
        instructions:
          "Motion3D Remote MCP Server v2.2 (Motion3D v3.2 · 7 MCP Tools) provides live search, package manifests, 11 free browser-local 3D tools (including 3D Camera Pre-vis Generator for Seedance/ComfyUI/Kling, 4K WebCodecs Cinema Recorder & GLB .bake Radiosity), 18 ComfyUI Three.js r180+ camera scripts via get_camera_previs_script, and 26 official @motion3d Shadcn/WebGPU-TSL React blocks (14 WebGPU+TSL + 12 free 3D works) at https://motion3d.dev. All free MIT assets, Shadcn/TSL blocks, ComfyUI scripts, and browser tools work anonymously without an API key.",
      });
    }

    if (method === "ping") {
      return jsonRpcResult(msg.id, {});
    }

    if (method === "tools/list") {
      return jsonRpcResult(msg.id, { tools: TOOL_DEFINITIONS });
    }

    if (method === "tools/call") {
      if (!params || typeof params.name !== "string") {
        return jsonRpcError(msg.id, -32602, "Invalid params: tools/call requires string 'name'.");
      }
      const toolResult = await handleToolCall(client, params.name, params.arguments);
      return jsonRpcResult(msg.id, toolResult);
    }

    if (method === "resources/list") {
      return jsonRpcResult(msg.id, { resources: RESOURCE_DEFINITIONS });
    }

    if (method === "resources/read") {
      if (!params || typeof params.uri !== "string") {
        return jsonRpcError(msg.id, -32602, "Invalid params: resources/read requires string 'uri'.");
      }
      const resData = await handleResourceRead(client, params.uri);
      return jsonRpcResult(msg.id, resData);
    }

    if (method === "prompts/list") {
      return jsonRpcResult(msg.id, { prompts: PROMPT_DEFINITIONS });
    }

    if (method === "prompts/get") {
      if (!params || typeof params.name !== "string") {
        return jsonRpcError(msg.id, -32602, "Invalid params: prompts/get requires string 'name'.");
      }
      const promptData = handlePromptGet(params.name, params.arguments);
      return jsonRpcResult(msg.id, promptData);
    }

    return jsonRpcError(msg.id, -32601, `Method not found: ${method}`);
  } catch (err) {
    const code = typeof err?.jsonRpcCode === "number" ? err.jsonRpcCode : -32603;
    return jsonRpcError(msg.id, code, err?.message || "Internal server error");
  }
}

async function readBoundedText(request, maxBytes) {
  const lenHeader = request.headers.get("content-length");
  if (lenHeader && Number(lenHeader) > maxBytes) {
    return { tooLarge: true, text: "" };
  }
  if (!request.body) {
    return { tooLarge: false, text: "" };
  }
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return { tooLarge: true, text: "" };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { tooLarge: false, text: new TextDecoder().decode(merged) };
}

function buildServerCard() {
  return {
    serverInfo: {
      name: SERVER_NAME,
      title: SERVER_TITLE,
      version: SERVER_VERSION,
      description:
        "Zero-install Remote Streamable HTTP MCP server v2.2 for Motion3D v3.2 (https://motion3d.dev) — search & install 108 WebGPU/TSL & WebGL2 3D blueprints (12 free MIT), 309 HTML-to-MP4 Video Skills (41 free), 26 @motion3d Shadcn blocks (14 WebGPU+TSL), 11 free browser 3D tools (incl. 3D Camera Pre-vis), 18 ComfyUI camera scripts, and 8 MIT design skills.",
      websiteUrl: "https://motion3d.dev/mcp/",
      repositoryUrl: "https://github.com/maomyu/motion3d-mcp",
    },
    transport: {
      type: "streamable-http",
      url: REMOTE_ENDPOINT_URL,
      protocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
    },
    authentication: {
      required: false,
      anonymousAccess:
        "Full live catalog search + 53 permanently free MIT works & Video Skills + 26 @motion3d Shadcn/TSL blocks + 11 free browser 3D tools + 18 ComfyUI camera pre-vis scripts + 8 MIT design skills",
      optionalBearer: "Authorization: Bearer m3d_... (personal API token from https://motion3d.dev for Pro assets)",
    },
    tools: TOOL_DEFINITIONS.map((t) => ({ name: t.name, title: t.title, description: t.description })),
    resources: RESOURCE_DEFINITIONS,
    prompts: PROMPT_DEFINITIONS,
    clients: {
      claude_code: `claude mcp add --transport http motion3d ${REMOTE_ENDPOINT_URL}`,
      cursor_or_codex_json: {
        mcpServers: {
          motion3d: {
            type: "http",
            url: REMOTE_ENDPOINT_URL,
          },
        },
      },
      local_stdio_cli: "claude mcp add motion3d -- npx -y motion3d-mcp",
    },
  };
}

function buildLandingHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Motion3D Remote MCP Server — https://mcp.motion3d.dev/mcp</title>
<meta name="description" content="Zero-install Remote Streamable HTTP MCP server v2.2 for Motion3D v3.2. Search 108 WebGPU/TSL & WebGL2 3D blueprints, 309 Video Skills, 26 @motion3d Shadcn blocks, 11 free browser 3D tools & 18 ComfyUI Three.js camera scripts in ChatGPT, Claude Code, Cursor, Codex & Antigravity." />
<link rel="canonical" href="https://mcp.motion3d.dev/" />
<script type="application/ld+json">${JSON.stringify({
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "Motion3D Remote MCP Server",
    applicationCategory: "DeveloperApplication",
    operatingSystem: "Cross-platform",
    url: "https://mcp.motion3d.dev/",
    softwareVersion: SERVER_VERSION,
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    description:
      "Hosted Remote Streamable HTTP MCP server v2.2 for Motion3D v3.2 — WebGPU/TSL & WebGL2 3D blueprints, HTML-to-MP4 Video Agent Skills, 26 @motion3d Shadcn blocks, 11 browser-local 3D tools, and 18 ComfyUI camera pre-vis scripts.",
  })}</script>
<style>
  :root { color-scheme: dark; --bg:#090b10; --card:#111520; --line:#232a3d; --fg:#f2f5fc; --muted:#9aa5bf; --acc:#5eead4; }
  * { box-sizing:border-box; }
  body { margin:0; font-family:ui-sans-serif,system-ui,-apple-system,sans-serif; background:var(--bg); color:var(--fg); line-height:1.6; }
  main { max-width:860px; margin:0 auto; padding:56px 24px 80px; }
  .pill { display:inline-block; padding:4px 12px; border-radius:999px; border:1px solid var(--line); color:var(--acc); font-size:12px; letter-spacing:.04em; text-transform:uppercase; }
  h1 { font-size:clamp(28px,4vw,42px); line-height:1.15; margin:16px 0 12px; }
  p.lead { color:var(--muted); font-size:17px; max-width:68ch; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:20px 22px; margin:20px 0; }
  h2 { font-size:18px; margin:0 0 10px; }
  pre { margin:10px 0 0; padding:14px 16px; background:#06080d; border:1px solid var(--line); border-radius:10px; overflow-x:auto; font-size:13px; color:#d7e3ff; }
  code { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; }
  ul { padding-left:20px; color:var(--muted); }
  li strong { color:var(--fg); }
  a { color:var(--acc); text-decoration:none; }
  a:hover { text-decoration:underline; }
  .grid { display:grid; gap:14px; grid-template-columns:repeat(auto-fit,minmax(260px,1fr)); }
</style>
</head>
<body>
<main>
  <span class="pill">Streamable HTTP MCP · v${SERVER_VERSION} · Motion3D v3.2 · 7 Tools · Zero-Auth Free Tier</span>
  <h1>Motion3D Remote MCP Server</h1>
  <p class="lead">Connect <strong>ChatGPT, Claude Code, Cursor, Codex, Windsurf, or Antigravity</strong> directly to <strong>Motion3D v3.2</strong>: <strong>108 WebGPU/TSL &amp; WebGL2 3D blueprints</strong> (12 free MIT), <strong>309 deterministic HTML-to-MP4 Video Skills</strong> (41 free), <strong>26 @motion3d Shadcn Registry blocks</strong> (incl. 14 WebGPU + TSL), <strong>11 browser-local 3D tools</strong> (incl. 3D Camera Pre-vis for Seedance/ComfyUI/Kling), <strong>18 ComfyUI Three.js camera scripts</strong>, and <strong>8 MIT Design &amp; 3D Craft Skills</strong> — zero API key required.</p>

  <div class="card">
    <h2>Remote MCP Endpoint (Streamable HTTP)</h2>
    <pre><code>${REMOTE_ENDPOINT_URL}</code></pre>
  </div>

  <div class="grid">
    <div class="card">
      <h2>Claude Code (1-line Remote)</h2>
      <pre><code>claude mcp add --transport http motion3d ${REMOTE_ENDPOINT_URL}</code></pre>
    </div>
    <div class="card">
      <h2>Cursor / Codex / Windsurf</h2>
      <pre><code>{
  "mcpServers": {
    "motion3d": {
      "type": "http",
      "url": "${REMOTE_ENDPOINT_URL}"
    }
  }
}</code></pre>
    </div>
  </div>

  <div class="card">
    <h2>Available MCP Tools &amp; Guided Prompts (Motion3D v3.2 · 7 Tools · Live Catalog)</h2>
    <ul>
      <li><strong>search_motion3d_works</strong> — Search 108 live 3D websites, hero/scroll sections, 3D UI components &amp; WebGPU/TSL or WebGL2/GLSL shaders by pillar, category, industry, Taxonomy v2.1 capabilities (<code>webgpu-tsl</code>, <code>soft-body-cloth</code>, <code>gaussian-splatting</code>), <code>renderer</code> (<code>webgpu-tsl</code> | <code>webgl2</code>), theme, or free MIT tier (12 Free MIT).</li>
      <li><strong>search_motion3d_skills</strong> — Search 309 deterministic HTML-to-MP4 Visual Video Agent Skills (<code>seek(t)</code> + zero-Python Node 22+ CDP / Playwright + FFmpeg local 1080p MP4 export; 41 Free MIT) by category, aspect ratio, or free tier.</li>
      <li><strong>get_motion3d_asset_detail</strong> — Inspect full Taxonomy v2.1 metadata, renderer, tech stack, palettes, file lists, and canonical live preview URLs.</li>
      <li><strong>get_motion3d_install_package</strong> — Get signed 120s ZIP download URLs (all 53 free MIT works &amp; video skills + 8 MIT design skills work anonymously; Pro via optional <code>Authorization: Bearer m3d_...</code>), plus <code>npx shadcn</code> and <code>npx skills add</code> commands.</li>
      <li><strong>list_motion3d_tools</strong> — Discover all 11 zero-login, 100% browser-local Motion3D 3D tools (incl. 3D Camera Pre-vis Generator, 4K WebCodecs Cinema Recorder, Neural Cloth &amp; Soft-Body Hero Lab, 3DGS Bubble Portal Hero Builder, AI 3D to 1MB WebGPU Studio &amp; GLB Compressor) filtered by <code>suite</code> (<code>all</code> | <code>ecommerce</code> | <code>webgpu-vfx</code>).</li>
      <li><strong>get_shadcn_tsl_block</strong> — List all 26 official Free MIT <code>@motion3d</code> Shadcn Registry blocks (incl. 14 WebGPU + TSL studio blocks) from <code>/r/registry.json</code>, or fetch any block's <code>npx shadcn@latest add @motion3d/&lt;name&gt;</code> CLI command, WebGPU/WebGL2 fallback notes, and full React TSX source.</li>
      <li><strong>get_camera_previs_script</strong> — Search 18 collision-free cinema camera pre-vis trajectories or retrieve paste-ready ComfyUI Three.js r180+ scripts (<code>comfyui-node</code> or <code>esm</code>) with anti-bleed Clean Clay, Linear Depth &amp; View/World Normal passes + Seedance/Kling prompts.</li>
      <li><strong>Guided Prompts</strong> — <code>quickstart_demo</code> (60-second visual tour), <code>build_3d_hero</code>, <code>make_launch_video</code>, <code>find_3d_website_blueprint</code>, and <code>find_launch_video_skill</code>.</li>
    </ul>
  </div>

  <p style="color:var(--muted);font-size:14px;">
    Local auto-extract CLI alternative: <code>claude mcp add motion3d -- npx -y motion3d-mcp</code> ·
    <a href="https://motion3d.dev/mcp/">Docs</a> ·
    <a href="https://github.com/maomyu/motion3d-mcp">GitHub</a> ·
    <a href="https://mcp.motion3d.dev/.well-known/mcp/server-card.json">Server Card JSON</a> ·
    <a href="https://mcp.motion3d.dev/health">Health</a>
  </p>
</main>
</body>
</html>`;
}

export function createWorkerHandler({ fetchImpl = fetch, upstreamOrigin = DEFAULT_UPSTREAM_ORIGIN } = {}) {
  return {
    async fetch(request) {
      const url = new URL(request.url);
      const pathname = url.pathname.replace(/\/+$/, "") || "/";
      const method = request.method.toUpperCase();

      if (method === "OPTIONS") {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }

      if (method === "GET" && pathname === "/health") {
        return Response.json(
          {
            ok: true,
            service: "motion3d-remote-mcp",
            name: SERVER_NAME,
            version: SERVER_VERSION,
            transport: "streamable-http",
            endpoint: REMOTE_ENDPOINT_URL,
            tools: TOOL_DEFINITIONS.length,
            upstream: upstreamOrigin,
          },
          { headers: { ...CORS_HEADERS, "Cache-Control": "no-store" } }
        );
      }

      if (method === "GET" && (pathname === "/.well-known/mcp/server-card.json" || pathname === "/.well-known/mcp.json")) {
        return Response.json(buildServerCard(), {
          headers: { ...CORS_HEADERS, "Cache-Control": "public, max-age=300" },
        });
      }

      if (method === "DELETE" && (pathname === "/mcp" || pathname === "/")) {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }

      if (method === "GET" && (pathname === "/mcp" || pathname === "/")) {
        const accept = (request.headers.get("accept") || "").toLowerCase();
        // Per MCP Streamable HTTP spec, stateless servers without unsolicited SSE streams return 405 to SSE-only GET
        if (pathname === "/mcp" && accept.includes("text/event-stream") && !accept.includes("text/html") && !accept.includes("application/json")) {
          return new Response("Method Not Allowed: stateless Streamable HTTP endpoint accepts POST /mcp", {
            status: 405,
            headers: { ...CORS_HEADERS, Allow: "POST, DELETE, OPTIONS" },
          });
        }
        if (accept.includes("application/json") && !accept.includes("text/html")) {
          return Response.json(buildServerCard(), {
            headers: { ...CORS_HEADERS, "Cache-Control": "public, max-age=300" },
          });
        }
        return new Response(buildLandingHtml(), {
          status: 200,
          headers: {
            ...CORS_HEADERS,
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "public, max-age=300",
          },
        });
      }

      if (method === "POST" && (pathname === "/mcp" || pathname === "/")) {
        const { tooLarge, text } = await readBoundedText(request, MAX_BODY_BYTES);
        if (tooLarge) {
          return Response.json(jsonRpcError(null, -32600, "Request body exceeds 256 KiB limit."), {
            status: 413,
            headers: CORS_HEADERS,
          });
        }

        let parsed;
        try {
          parsed = JSON.parse(text);
        } catch {
          return Response.json(jsonRpcError(null, -32700, "Parse error: invalid JSON body."), {
            status: 400,
            headers: CORS_HEADERS,
          });
        }

        const apiKey = extractApiKey(request);
        const client = createUpstreamClient({ baseUrl: upstreamOrigin, apiKey, fetchImpl });

        const incomingSessionId = request.headers.get("mcp-session-id");
        const isInit = !Array.isArray(parsed) && parsed?.method === "initialize";
        const sessionId = incomingSessionId || (isInit ? crypto.randomUUID() : null);

        const responseHeaders = {
          ...CORS_HEADERS,
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
        };

        if (Array.isArray(parsed)) {
          if (parsed.length === 0) {
            return Response.json(jsonRpcError(null, -32600, "Invalid Request: empty JSON-RPC batch."), {
              status: 400,
              headers: responseHeaders,
            });
          }
          const responses = (await Promise.all(parsed.map((item) => dispatchJsonRpcMessage(item, client)))).filter(
            (r) => r !== null
          );
          if (responses.length === 0) {
            return new Response(null, { status: 202, headers: responseHeaders });
          }
          return new Response(JSON.stringify(responses), { status: 200, headers: responseHeaders });
        }

        const result = await dispatchJsonRpcMessage(parsed, client);
        if (result === null) {
          return new Response(null, { status: 202, headers: responseHeaders });
        }

        const rpcMethod = parsed?.method || "unknown";
        console.log(
          JSON.stringify({
            event: "mcp_rpc",
            method: rpcMethod,
            tool: rpcMethod === "tools/call" ? parsed?.params?.name : undefined,
            authenticated: Boolean(apiKey),
            ok: !result.error && !result.result?.isError,
          })
        );

        return new Response(JSON.stringify(result), { status: 200, headers: responseHeaders });
      }

      return Response.json(
        { error: "Not Found", mcp_endpoint: REMOTE_ENDPOINT_URL, server_card: "https://mcp.motion3d.dev/.well-known/mcp/server-card.json" },
        { status: 404, headers: CORS_HEADERS }
      );
    },
  };
}

export default createWorkerHandler();
