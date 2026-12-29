/**
 * Motion3D Hosted Remote Streamable HTTP MCP Server (Cloudflare Worker — v2.5.0)
 * ----------------------------------------------------------------------------
 * Zero-install remote MCP endpoint: https://mcp.motion3d.dev/mcp
 *
 * Implements MCP Streamable HTTP (2025-11-25 / 2025-06-18 / 2025-03-26 / 2024-11-05) over
 * stateless Workers, sharing 100% of core logic & flat tool schemas with Local
 * Stdio (`motion3d-mcp`, 16 local / 12 remote tools):
 *   - POST /mcp (and POST /)           JSON-RPC 2.0 requests & batches
 *   - DELETE /mcp                      405: signed sessions are stateless and cannot be revoked server-side
 *   - GET /mcp                         Server Card (JSON) / Landing Page (HTML) / 405 for SSE-only
 *   - GET /.well-known/mcp/server-card.json
 *   - GET /health                      Health & version probe
 *
 * Anonymous requests browse all 428+ live assets (119+ 3D works + 309 Video Skills),
 * open watermark-free live previews for all 119+ public 3D works, 26 free MIT Shadcn/TSL
 * blocks, 11 browser tools, 18 camera previs scripts, and read/extract source files of
 * all free MIT assets. Commercial Pro source archives (`/_pkg/pro/*`) strictly require
 * `Authorization: Bearer m3d_...` (or `X-Motion3D-Api-Key`), forwarded ONLY to
 * same-origin https://motion3d.dev API calls.
 */

import { createAuth, transportSessions, metadata, authResponse, AuthFailure, requireScopes } from "./auth.js";
import { readZipResponse, zipErrorPayload } from "../../src/zip-download.js";
import { reportCall } from "./receipts.js";
import { ACCOUNT_ENTITLEMENTS_DESCRIPTION, ACCOUNT_ENTITLEMENTS_PARAM_DESCRIPTIONS, CARD_URI, CARD_MIME, CARD_TOOLS, FEED_URIS, PUBLIC_CARD_HINT, SERVER_INSTRUCTIONS, capabilityObject, language, publicAsset, validJourney, accountResult, actionUrl, getAssetCardResource, releaseOrder, securitySchemes } from "../../src/conversion-ux.js";
import { installGate } from "../../src/source-inspector.js";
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
  assetPresentation,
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
import { computeOpenPreviewCounts, getOpenPreviewInfo, OPEN_PREVIEW_COUNTS } from "../../src/open-previews.js";
import { INSPECT_ASSET_TYPES, isValidSlug, listAssetFiles, readAssetFile } from "../../src/source-inspector.js";
import { COMPOSER_FRAMEWORKS, composeMotion3DPlan } from "../../src/composer.js";
import { VERIFY_FRAMEWORKS, VERIFY_RENDERERS, buildVerifyChecklist } from "../../src/verify-rules.js";
import {
  BRAND_EXTRACT_TOOL_NAME,
  BRAND_EXTRACT_TOOL_TITLE,
  BRAND_EXTRACT_TOOL_DESCRIPTION,
  BRAND_EXTRACT_INPUT_SCHEMA,
  runExtractBrandDna,
} from "../../src/studio-tools.js";

export const SERVER_NAME = "motion3d-mcp";
export const SERVER_TITLE = "Motion3D Remote MCP Server";
export const SERVER_VERSION = "2.7.0";
export const DEFAULT_UPSTREAM_ORIGIN = "https://motion3d.dev";
export const REMOTE_ENDPOINT_URL = "https://mcp.motion3d.dev/mcp";
const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_BODY_BYTES = 262144;
const MAX_REDIRECTS = 5;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Accept, Authorization, Mcp-Session-Id, MCP-Protocol-Version, X-Motion3D-Api-Key, X-Motion3D-Connect-Handle",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id, MCP-Protocol-Version",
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

function jsonToolResponse(payload) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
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

function createUpstreamClient({ baseUrl = DEFAULT_UPSTREAM_ORIGIN, actor = null, service, fresh = false, clientIp = "", fetchImpl = fetch } = {}) {
  const origin = String(baseUrl).replace(/\/+$/, "");

  async function safeFetch(routePath, { accept = "application/json", method = "GET", body } = {}) {
    let currentUrl = /^https?:\/\//i.test(routePath)
      ? routePath
      : `${origin}${routePath.startsWith("/") ? routePath : `/${routePath}`}`;

    let res = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      let parsed;
      try {
        parsed = new URL(currentUrl, origin);
      } catch {
        throw new UpstreamApiError("Invalid upstream URL", { status: 0, code: "INVALID_URL" });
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
      if (hop === 0 && body !== undefined) {
        headers["Content-Type"] = "application/json";
      }
      const isBrandExtract = parsed.pathname === "/api/v2/studio/brand-extract";
      if (hop === 0 && clientIp && isBrandExtract) {
        headers["X-M3D-Studio-Client-Ip"] = clientIp;
      }
      if (!sameOrigin || parsed.username || parsed.password) throw new UpstreamApiError("Untrusted upstream destination", {code:"UNSAFE_URL"});

      const fetchInit = {
        method: hop === 0 ? method : "GET",
        redirect: "manual",
        headers,
        ...(isBrandExtract ? { timeoutMs: 30000 } : {}),
      };
      if (hop === 0 && body !== undefined) {
        fetchInit.body = body;
      }

      // Cache anonymous read-only public catalog/registry GETs briefly at edge; NEVER cache authenticated requests
      if (
        !actor && !fresh &&
        method === "GET" &&
        sameOrigin &&
        (parsed.pathname === "/api/catalog" ||
          parsed.pathname === "/api/skills" ||
          parsed.pathname === "/agent-skills-public.json" ||
          parsed.pathname === "/llms.txt" ||
          parsed.pathname === "/r/registry.json" ||
          /^\/r\/[a-z0-9-_]+\.json$/i.test(parsed.pathname))
      ) {
        fetchInit.cf = { cacheEverything: true, cacheTtl: 60 };
      }

      try {
        const privateRoute = /^\/api\/(?:works\/|skills\/|download\/(?:work|skill)\/|v2\/me\/entitlements$|v2\/studio\/brand-extract$)/.test(parsed.pathname);
        // Always sign `/api/v2/studio/brand-extract` with `mcp` HMAC (even when anonymous!) when site
        // signing secrets are configured, so Netlify trusts our authoritative `X-M3D-Studio-Client-Ip`
        // (`cf-connecting-ip`) and enforces independent 3/day/IP quotas per anonymous MCP user.
        const shouldSign =
          (Boolean(actor) && privateRoute) ||
          (isBrandExtract && typeof service?.canSign === "function" && service.canSign("site"));
        res = shouldSign
          ? await service.signed("site", parsed.pathname + parsed.search, fetchInit, actor)
          : await fetchImpl(currentUrl, fetchInit);
      } catch (err) {
        throw new UpstreamApiError("Failed to reach Motion3D API", {
          status: 502,
          code: "NETWORK_ERROR",
        });
      }

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) break;
        if (actor || hop === MAX_REDIRECTS) {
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

  async function requestJson(routePath, { method = "GET", body } = {}) {
    const res = await safeFetch(routePath, {
      accept: "application/json",
      method,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = `Motion3D API returned HTTP ${res.status}`;
      throw new UpstreamApiError(msg, {
        status: res.status,
        code: data.error?.code || data.code || data.reason || `HTTP_${res.status}`,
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

  async function downloadUint8Array(routePath) {
    const res = await safeFetch(routePath, { accept: "application/zip, application/octet-stream, */*" });
    if (!res || !res.ok) {
      const status = res?.status || 500;
      const errMsg = `Failed to download package (HTTP ${status})`;
      const payload = await zipErrorPayload(res);
      throw new UpstreamApiError(errMsg, {
        status,
        code: payload?.code || `HTTP_${status}`,
        payload,
      });
    }
    return readZipResponse(res);
  }

  return {
    baseUrl: origin,
    hasApiKey: Boolean(actor),
    canInspectAccount: actor?.scope.split(" ").includes("mcp:entitlements"),
    getAccount:(type,slug)=>requestJson("/api/v2/me/entitlements"+(type?"?"+new URLSearchParams({type,slug}):"")),
    getPublicAsset:(type,slug)=>requestJson(`/api/v2/assets/${type}/${encodeURIComponent(slug)}/public`),
    getFeed:(params={})=>requestJson("/api/v2/releases/whats-new"+(Object.keys(params).length?"?"+new URLSearchParams(params):"")),
    getCatalog: () => requestJson("/api/catalog"),
    getSkillsCatalog: () => requestJson("/api/skills"),
    getAgentSkills: () => requestJson("/agent-skills-public.json"),
    getWorkDetail: (slug) => requestJson(`/api/works/${encodeURIComponent(slug)}`),
    getSkillDetail: (slug) => requestJson(`/api/skills/${encodeURIComponent(slug)}`),
    unlockAsset: (type, slug) => {
      const seg = type === "skill" ? "skills" : "works";
      return requestJson(`/api/${seg}/${encodeURIComponent(slug)}/unlock`, { method: "POST" });
    },
    getShadcnRegistry: () => requestJson("/r/registry.json"),
    getShadcnBlock: (name) => requestJson(`/r/${encodeURIComponent(name)}.json`),
    prepareInstall: (type, slug) => {
      const kind = type === "skill" ? "skill" : "work";
      return requestJson(`/api/download/${kind}/${encodeURIComponent(slug)}?format=json`);
    },
    downloadUint8Array,
    extractBrandDna: ({ url, visual_dna = true, refresh = false } = {}) =>
      requestJson("/api/v2/studio/brand-extract", {
        method: "POST",
        body: {
          url,
          visual_dna: Boolean(visual_dna),
          ...(refresh ? { refresh: true } : {}),
        },
      }),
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
      lines.push(`Rotate or activate your token via \`npx motion3d-mcp activate <m3d_token>\` or pass \`Authorization: Bearer m3d_...\` (get token at ${withMcpUtm(`${baseUrl}/`, "auth_retry")}).`);
    } else if (err.code === "AUTH_REQUIRED" || err.code === "MEMBERSHIP_REQUIRED" || err.code === "UPGRADE_OR_BUY") {
      lines.push(`Access requires Pro authorization (${err.code}).`);
      lines.push(err.message);
      if (p.asset_url) lines.push(`Asset page: ${withMcpUtm(p.asset_url, "pro_gate")}`);
      lines.push(`Pricing & plans: ${withMcpUtm(p.upgrade_url || `${baseUrl}/plans/`, "pro_gate")}`);
      lines.push(`Pass header Authorization: Bearer m3d_... to this remote MCP endpoint, or run \`npx motion3d-mcp activate <m3d_token>\` for local stdio MCP.`);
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

const connectCodeSchema = { type:"string", pattern:"^[A-Za-z0-9_-]{22}$" };
const releaseSchemas = { sort:{type:"string",enum:["relevance","newest"]}, since:{type:"string",format:"date-time"}, connect_code:connectCodeSchema };
export const TOOL_DEFINITIONS = [
  {
    name: "search_motion3d_works",
    title: "Search 3D Websites, Sections, Components & Shaders",
    description:
      "Search and preview interactive 3D websites, hero sections, UI components, and shader backgrounds before writing code — all 119+ public 3D works include open watermark-free fullscreen previews (/preview/<slug>/?clean=1). Tech: Three.js, WebGPU/TSL & WebGL2 for Next.js, Vite React, Vue, or HTML; commercial source ZIPs remain entitlement-protected.",
    inputSchema: {
      type: "object",
      properties: {
        ...releaseSchemas,
        query: { type: "string", description: "Search keywords in EN or ZH (e.g. 'glass hero', 'threejs ecommerce', 'webgpu cloth', '暗黑科技首屏')" },
        pillar: { type: "string", enum: WEB_PILLARS, description: "Filter by type: websites, sections, components, or scenes-shaders" },
        category: {
          type: "string",
          description:
            "Subcategory: full-website, ecommerce-store, portfolio-studio, scroll-film, hero-section, scroll-section, product-stage, interactive-footer, 3d-ui, micro-interaction, navigation-layout, data-hud, 3d-scene, webgl-shader, ambient-background",
        },
        industry: {
          type: "string",
          description:
            "Business industry: ai-tech, saas-fintech, ecommerce-dtc, luxury-fashion, studio-portfolio, architecture-travel, automotive-hardware, culture-food-media",
        },
        capability: {
          type: "string",
          description:
            "Interactive feature: 3d-object, scroll-choreography, cursor-physics, configurator-cart, live-controller, audio-reactive, webgpu-tsl, soft-body-cloth, gaussian-splatting",
        },
        interaction: { type: "string", description: "Legacy alias for capability; automatically mapped" },
        renderer: { type: "string", enum: RENDERERS, description: "Graphics engine filter: webgpu-tsl or webgl2" },
        theme: { type: "string", description: "Visual mood: dark, light, or editorial-color" },
        delivery: { type: "string", description: "Delivery channel: free-mit, pro, single-buy, mcp, shadcn" },
        difficulty: { type: "string", description: "Complexity: beginner, intermediate, or advanced" },
        tier: { type: "string", enum: ["all", "free", "featured", "standard"], default: "all", description: "Access tier (default: all)" },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 12, description: "Maximum results (1-50, default: 12)" },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: "search_motion3d_skills",
    title: "Search Deterministic 1080p/4K MP4 Video Skills",
    description:
      "Find ready-to-customize product launch videos, UI demos, and social shorts (310 Video Skills, 42 free MIT — led by Mori 30s 60fps 3D foldable desk flagship `mori-desk-foldable-promo`) that render locally into 1080p/4K MP4 for $0/render. Filter by goal, aspect ratio (16:9, 9:16, 1:1), or free access. Tech: deterministic HTML-to-MP4 via Playwright + FFmpeg.",
    inputSchema: {
      type: "object",
      properties: {
        ...releaseSchemas,
        query: { type: "string", description: "Search keywords in EN or ZH (e.g. 'saas launch', '9:16 reels', '3d hardware', '产品发布片')" },
        skill_group: {
          type: "string",
          enum: SKILL_GROUPS,
          description: "Group: commercial (launch-film, ui-demo, brand-ident, social-short) or editorial-craft (explainer, motion-craft, shot-pack)",
        },
        category: { type: "string", description: "Category: launch-film, ui-demo, brand-ident, social-short, explainer, motion-craft, shot-pack" },
        access: { type: "string", enum: ["all", "free", "pro"], default: "all", description: "Access level: all, free, or pro (default: all)" },
        aspect_ratio: { type: "string", description: "Aspect ratio filter: 16:9, 9:16, or 1:1" },
        difficulty: { type: "string", description: "Complexity: beginner, intermediate, or advanced" },
        delivery: { type: "string", description: "Delivery channel: free-mit, pro, mcp, npx-skills" },
        limit: { type: "integer", minimum: 1, maximum: 100, default: 15, description: "Maximum results (1-100, default: 15)" },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: "get_motion3d_asset_detail",
    title: "Get Motion3D Asset Detail",
    description:
      "Inspect a single 3D website or launch video template — get its live watermark-free preview link (?clean=1), visual palette, editable slots, access tier, and technical stack (Three.js / WebGPU / TSL / WebGL2).",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", minLength: 1, description: "Asset slug from search_motion3d_works or search_motion3d_skills" },
        type: { type: "string", enum: ["auto", "work", "skill"], default: "auto", description: "Asset type: auto, work, or skill (default: auto)" },
      },
      required: ["slug"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: "list_asset_files",
    title: "List Asset Files & Editable Slots",
    description:
      "List the file tree, byte sizes, module tags (scene, shader, tsl, motion, skill-doc, tokens, render-script), and editable business slots for a 3D work, Video Skill, or @motion3d Shadcn/TSL block without downloading a full ZIP. Free MIT files are public. " + PUBLIC_CARD_HINT,
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", minLength: 1, description: "Asset slug (e.g. 'stratum-echo', 'tsl-liquid-glass-card', 'code-diff-devtool-launch')" },
        type: { type: "string", enum: INSPECT_ASSET_TYPES, default: "auto", description: "Asset type: auto, work, skill, or block (default: auto)" },
      },
      required: ["slug"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: "read_asset_file",
    title: "Read Granular Asset Source File",
    description:
      "Read a specific source file (Three.js scene JS/TS, GLSL/TSL shader, React TSX block, SKILL.md, shot-grammar.md, design-tokens.json) by relative path with optional start_line/end_line pagination so you can extract individual modules into Next.js, Vite React, Vue, or HTML. Strict path-traversal block and zero-leak Pro authorization. " + PUBLIC_CARD_HINT,
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", minLength: 1, description: "Asset slug" },
        path: { type: "string", minLength: 1, description: "Relative file path from list_asset_files (e.g. 'js/main.js', 'SKILL.md')" },
        type: { type: "string", enum: INSPECT_ASSET_TYPES, default: "auto", description: "Asset type: auto, work, skill, or block (default: auto)" },
        start_line: { type: "integer", minimum: 1, description: "Optional 1-based start line (default: 1)" },
        end_line: { type: "integer", minimum: 1, description: "Optional inclusive end line (max 300 lines / 48KB per call)" },
      },
      required: ["slug", "path"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: "compose_motion3d_plan",
    title: "Compose Multi-Framework 3D Integration Plan",
    description:
      "Combine 1 to 6 Motion3D assets into a ready-to-ship integration plan for Next.js App Router, Vite React, Vue 3, or Vanilla HTML with editable brand copy/colors and built-in stability guards. Tech: pinned three@0.187.0, SSR/'use client'/StrictMode guards, full WebGL/WebGPU dispose(), WebGPU->WebGL2 fallback, and optional MIT animejs@5 clock.",
    inputSchema: {
      type: "object",
      properties: {
        slugs: {
          type: "array",
          items: { type: "string", minLength: 1 },
          minItems: 1,
          maxItems: 6,
          description: "1 to 6 Motion3D asset slugs to combine (e.g. ['stratum-echo', 'tsl-liquid-glass-card'])",
        },
        framework: {
          type: "string",
          enum: COMPOSER_FRAMEWORKS,
          default: "nextjs-app-router",
          description: "Target framework: nextjs-app-router, vite-react, vue3, or vanilla-html",
        },
        brand_dna: { type: "object", description: "The complete extract_brand_dna result or its brand_dna object. Explicit brand_name and accent_color have priority." },
        brand_name: { type: "string", description: "Your brand or product name" },
        accent_color: { type: "string", description: "Primary brand hex color token" },
        include_animejs: {
          type: "boolean",
          default: false,
          description: "Include optional pure-MIT animejs@^5.0.1 + animejs/adapters/three deterministic clock recipe",
        },
        camera_preset: { type: "string", description: "Optional cinema camera previs preset id" },
      },
      required: ["slugs"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: "get_verify_checklist",
    title: "Lightweight 3D & Video Self-Verify Checklist",
    description:
      "Catch broken 3D pages and unreadable 9:16 videos in 10 seconds (`npx motion3d-mcp verify <dir>`) — optionally pass `code_snippet` to run instant static checks covering Next.js/Vue/WebGPU guards, WebGL disposal, mobile DPR, 9:16 safe zones, font legibility, text coverage, and WCAG contrast.",
    inputSchema: {
      type: "object",
      properties: {
        framework: {
          type: "string",
          enum: VERIFY_FRAMEWORKS,
          default: "nextjs-app-router",
          description: "Target framework: nextjs-app-router, vite-react, vue3, vanilla-html, or video-skill",
        },
        renderer: { type: "string", enum: VERIFY_RENDERERS, default: "auto", description: "Renderer: auto, webgpu-tsl, or webgl2" },
        code_snippet: { type: "string", description: "Optional source code snippet (up to 64KB) to audit statically" },
        file_path: { type: "string", description: "Optional virtual filename for the code_snippet" },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "get_motion3d_install_package",
    title: "Get Install Commands & Signed Package Link",
    description:
      "Retrieve ready-to-run installation commands (npx shadcn, npx skills add, npx motion3d-mcp setup, curl/unzip) and a signed 120-second ZIP download manifest for any free MIT Motion3D asset anonymously, or any Pro asset with Authorization: Bearer m3d_....",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", minLength: 1, description: "Asset slug to install" },
        type: { type: "string", enum: ["auto", "work", "skill"], default: "auto", description: "Asset type: auto, work, or skill (default: auto)" },
      },
      required: ["slug"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    name: "list_motion3d_tools",
    title: "List Motion3D /studio/ & 11 Free Browser 3D Tools",
    description:
      "List Motion3D's unified /studio/ workspace (3D Site Remix, AI Video Camera Pre-vis, 3D 1MB Optimizer, and 2-step AI Connect) plus all 11 free zero-login local browser 3D tools (including 4K Cinema Recorder and GLB Compressor). Zero API key required.",
    inputSchema: {
      type: "object",
      properties: {
        connect_code: connectCodeSchema,
        suite: {
          type: "string",
          enum: TOOL_SUITES,
          default: "all",
          description: "Tool suite filter: all (11 tools), ecommerce (4 tools), or webgpu-vfx (7 tools). Default: all",
        },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "get_shadcn_tsl_block",
    title: "List or Fetch 26 Free MIT @motion3d Shadcn & WebGPU/TSL Blocks",
    description:
      "List all 26 free MIT @motion3d Shadcn blocks (14 WebGPU + TSL studio shaders/effects + 12 interactive 3D work blocks) or fetch a specific block's `npx shadcn@latest add @motion3d/<name>` CLI command, WebGPU->WebGL2 fallback notes, and full drop-in React TSX component source. Zero API key required.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Optional block slug (e.g. 'dither-tide' or 'tsl-liquid-glass-card'). Omit to list all 26 blocks.",
        },
        filter: {
          type: "string",
          enum: SHADCN_BLOCK_FILTERS,
          default: "all",
          description: "Optional filter when listing: all, tsl (14 WebGPU+TSL blocks), or works (12 free 3D blocks). Default: all",
        },
        include_code: {
          type: "boolean",
          description: "Include full React TSX component source code. Defaults to false when listing, true when fetching a specific name.",
        },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: "get_camera_previs_script",
    title: "Search & Generate ComfyUI Three.js r180+ Camera Pre-vis Scripts",
    description:
      "Search 18 collision-free cinema camera pre-vis trajectories or retrieve a runnable Three.js r180+ / ComfyUI camera script with Clean Clay, Linear Depth, or View Normal passes + Seedance/Kling prompts. Zero API key required.",
    inputSchema: {
      type: "object",
      properties: {
        preset: { type: "string", description: "Camera preset id (e.g. 'low-drone-flythrough', 'product-360-macro', 'hitchcock-dolly-zoom'). Omit to search/list all 18." },
        query: { type: "string", description: "Search keyword (EN or ZH) when listing presets." },
        group: { type: "string", enum: PREVIS_GROUPS, default: "all", description: "Preset category filter." },
        scene: { type: "string", default: "shibuya-crossing", description: "Graybox scene calibration." },
        pass: { type: "string", enum: PREVIS_PASSES, default: "clay", description: "Render pass: clay, depth, normal, or wireframe." },
        duration: { type: "number", minimum: 2, maximum: 20, default: 8, description: "Shot duration in seconds." },
        fps: { type: "integer", default: 24, description: "Frame rate (24 or 30)." },
        focal_mm: { type: "number", minimum: 14, maximum: 135, description: "Optional 35mm focal length override." },
        easing: { type: "string", enum: PREVIS_EASINGS, default: "cinema-smooth", description: "Easing cadence." },
        aspect: { type: "string", enum: ["16:9", "1080p", "9:16", "1:1"], default: "16:9", description: "Output aspect ratio." },
        format: { type: "string", enum: PREVIS_FORMATS, default: "comfyui-node", description: "Script format: comfyui-node or esm." },
        normal_space: { type: "string", enum: ["view", "world"], default: "view", description: "Normal space: view or world." },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "get_account_entitlements",
    title: "Account entitlements",
    description: ACCOUNT_ENTITLEMENTS_DESCRIPTION,
    inputSchema: {
      type: "object",
      properties: {
        type: { type: "string", enum: ["work", "skill"], description: ACCOUNT_ENTITLEMENTS_PARAM_DESCRIPTIONS.type },
        slug: { type: "string", description: ACCOUNT_ENTITLEMENTS_PARAM_DESCRIPTIONS.slug },
        intent: { type: "string", enum: ["inspect", "link"], description: ACCOUNT_ENTITLEMENTS_PARAM_DESCRIPTIONS.intent },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, idempotentHint: true, destructiveHint: false },
  },
  {
    name: BRAND_EXTRACT_TOOL_NAME,
    title: BRAND_EXTRACT_TOOL_TITLE,
    description: BRAND_EXTRACT_TOOL_DESCRIPTION,
    inputSchema: BRAND_EXTRACT_INPUT_SCHEMA,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
].map(tool => ({...tool,securitySchemes:securitySchemes(tool.name),_meta:{securitySchemes:securitySchemes(tool.name)}}));

export const RESOURCE_DEFINITIONS = [
  {uri:CARD_URI,name:"asset_card",mimeType:CARD_MIME},
  ...FEED_URIS.map((uri,i)=>({uri,name:i?"catalog_whats_new":"whats_new",mimeType:"application/json"})),
  {
    uri: "motion3d://catalog/summary",
    name: "Motion3D Live Catalog Summary (llms.txt)",
    description: "Live overview, pricing tiers, MCP & CLI commands, all 119+ open previews, and catalog counts directly from motion3d.dev/llms.txt.",
    mimeType: "text/markdown",
  },
  {
    uri: "motion3d://catalog/free",
    name: "Motion3D Permanently Free MIT Assets",
    description: "Live JSON directory of all permanently free MIT commercial 3D works and free deterministic Video Skills.",
    mimeType: "application/json",
  },
];

export const PROMPT_DEFINITIONS = [
  {
    name: "quickstart_demo",
    description:
      "First-time Motion3D 60-second visual tour — pick 1 of 3 flagship free MIT experiences (3D crystal hero, drop-in TSL block, or HD launch video) with zero API key.",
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
    description: "Extract or install a free MIT 3D website hero into Next.js, Vite React, Vue 3, or HTML and verify in 10 seconds.",
    arguments: [
      { name: "product_name", description: "Your product or brand name (e.g. NebulaGrid / 星穹算力)", required: true },
      { name: "framework", description: "Target framework: nextjs-app-router, vite-react, vue3, or vanilla-html", required: false },
      { name: "tagline", description: "Optional short headline or value proposition", required: false },
    ],
  },
  {
    name: "make_launch_video",
    description: "Select a free MIT deterministic 1080p/4K MP4 launch video skill and outline the fast 6-frame QA storyboard + local render workflow.",
    arguments: [
      { name: "product_name", description: "Your product or app name (e.g. LightYear / 光年笔记)", required: true },
      { name: "aspect_ratio", description: "Video format: 16:9 (widescreen launch) or 9:16 (Reels/TikTok/Shorts). Default: 16:9", required: false },
    ],
  },
  {
    name: "find_3d_website_blueprint",
    description: "Find and compare the best Motion3D Three.js / WebGPU / WebGL2 3D websites or sections for a target industry and visual style.",
    arguments: [
      { name: "industry", description: "Target industry (e.g. ai-tech, saas-fintech, ecommerce-dtc, luxury-fashion, studio-portfolio)", required: true },
      { name: "style", description: "Desired visual mood or interaction (e.g. dark obsidian glass, light editorial, scroll 3D product stage)", required: false },
    ],
  },
  {
    name: "find_launch_video_skill",
    description: "Select a deterministic HTML-to-MP4 Video Agent Skill for a product launch, UI demo, or social short.",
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

function matchesProperty(value, schema) {
  if (schema.enum && !schema.enum.includes(value)) return false;
  switch (schema.type) {
    case "array":
      return Array.isArray(value) && value.length >= (schema.minItems ?? 0) &&
        value.length <= (schema.maxItems ?? Infinity) && value.every(item => matchesProperty(item, schema.items));
    case "integer":
    case "number":
      return Number.isFinite(value) && (schema.type !== "integer" || Number.isInteger(value)) &&
        value >= (schema.minimum ?? -Infinity) && value <= (schema.maximum ?? Infinity);
    case "string":
      return typeof value === "string" && [...value].length >= (schema.minLength ?? 0) &&
        (!schema.pattern || new RegExp(schema.pattern).test(value));
    default:
      return typeof value === schema.type;
  }
}

async function handleToolCall(client, name, rawArgs = {}) {
  const args = rawArgs;
  const origin = client.baseUrl;

  try {
    const def=TOOL_DEFINITIONS.find(t=>t.name===name);
    if (def) {
      const props=def.inputSchema.properties;
      if (!capabilityObject(args) || (def.inputSchema.required || []).some(k => !Object.hasOwn(args,k)) ||
          Object.entries(args).some(([k,v]) => !Object.hasOwn(props,k) || !matchesProperty(v,props[k])))
        throw Error("Invalid tool arguments");
    }
    if (name === "get_account_entitlements") return await accountResult(client,args);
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

      const { items: ranked, mode: searchMode } = rankSearchCandidates(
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

      const filtered = await releaseOrder(client, ranked, "work", args);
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

      const { items: ranked, mode: searchMode } = rankSearchCandidates(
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

      const filtered = await releaseOrder(client, ranked, "skill", args);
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
      return jsonToolResponse(payload);
    }

    if (name === "get_motion3d_asset_detail") {
      const slug = String(args.slug || "").trim();
      if (!isValidSlug(slug)) throw Error("Invalid asset slug");
      const resolved = await resolveAssetType(client, slug, args.type || "auto");
      if (!resolved) {
        return {
          isError: true,
          content: [{ type: "text", text: `Asset "${slug}" was not found in Motion3D's live catalog. Call search_motion3d_works or search_motion3d_skills to find valid slugs.` }],
        };
      }
      if (client.session.apps) return jsonToolResponse({asset:publicAsset(await client.getPublicAsset(resolved,slug), resolved, slug, client), install_hint:PUBLIC_CARD_HINT});
      if (resolved === "skill") {
        const d = await client.getSkillDetail(slug);
        return jsonToolResponse(await assetPresentation(client,"skill",d, origin, withMcpUtm,"get_motion3d_install_package"));
      }
      const d = await client.getWorkDetail(slug);
      return jsonToolResponse(await assetPresentation(client,"work",d, origin, withMcpUtm,"get_motion3d_install_package"));
    }

    if (name === "list_asset_files") {
      const res = await listAssetFiles({
        client,
        slug: args.slug,
        type: args.type || "auto",
        origin,
        withUtm: withMcpUtm,
      });
      if (res.structuredContent) return {isError:false,structuredContent:res.structuredContent,content:res.content};
      if (res.isError) return { isError: true, content: [{ type: "text", text: res.text }] };
      return jsonToolResponse(res.payload);
    }

    if (name === "read_asset_file") {
      const res = await readAssetFile({
        client,
        slug: args.slug,
        type: args.type || "auto",
        path: args.path,
        start_line: args.start_line,
        end_line: args.end_line,
        origin,
        withUtm: withMcpUtm,
      });
      if (res.structuredContent) return {isError:false,structuredContent:res.structuredContent,content:res.content};
      if (res.isError) return { isError: true, content: [{ type: "text", text: res.text }] };
      return jsonToolResponse(res.payload);
    }

    if (name === "compose_motion3d_plan") {
      const res = await composeMotion3DPlan({
        client,
        slugs: args.slugs,
        framework: args.framework || "nextjs-app-router",
        brand_dna: args.brand_dna,
        brand_name: args.brand_name,
        accent_color: args.accent_color,
        include_animejs: Boolean(args.include_animejs),
        camera_preset: args.camera_preset || "",
        origin,
        withUtm: withMcpUtm,
      });
      if (res.isError) return { isError: true, content: [{ type: "text", text: res.text }] };
      return jsonToolResponse(res.payload);
    }

    if (name === "get_verify_checklist") {
      const payload = buildVerifyChecklist({
        framework: args.framework || "nextjs-app-router",
        renderer: args.renderer || "auto",
        code_snippet: args.code_snippet || "",
        file_path: args.file_path || "",
      });
      return jsonToolResponse(payload);
    }

    if (name === "get_motion3d_install_package") {
      const slug = String(args.slug || "").trim();
      if (!slug) {
        return { isError: true, content: [{ type: "text", text: "Missing required parameter: slug" }] };
      }
      if (!isValidSlug(slug)) {
        return {
          isError: true,
          content: [{ type: "text", text: `Invalid asset slug "${slug}" — slugs must be lowercase alphanumeric hyphenated identifiers.` }],
        };
      }
      const resolved = await resolveAssetType(client, slug, args.type || "auto");
      if (!resolved) {
        return {
          isError: true,
          content: [{ type: "text", text: `Asset "${slug}" was not found in Motion3D's live catalog.` }],
        };
      }
      const gate = await installGate(client,resolved,slug);
      if (gate) return {isError:gate.isError,content:gate.content,structuredContent:gate.structuredContent};
      const manifest = await client.prepareInstall(resolved, slug);
      const target = new URL(manifest.download_url, origin);
      if (!manifest.download_url || target.origin !== origin || target.username || target.password) throw Error("Invalid package destination");
      const downloadUrl = target.href;
      const defaultDir = resolved === "skill" ? `.agents/skills/${slug}` : `motion3d-${slug}`;
      const preview =
        resolved === "work"
          ? getOpenPreviewInfo(slug, origin, withMcpUtm, "install", {
              tier: manifest?.is_free ? "free" : manifest?.tier,
              previewAvailable: manifest?.preview_available,
            })
          : null;

      const installCommands = {
        ...(resolved === "work" && manifest.is_free
          ? { shadcn_cli: `npx shadcn@latest add ${origin}/r/${slug}.json` }
          : {}),
        ...(resolved === "skill"
          ? { npx_skills_bundle: `npx skills add maomyu/motion3d-skills` }
          : {}),
        local_mcp_auto_setup: "npx motion3d-mcp setup claude-code",
        ...(downloadUrl
          ? {
              curl_and_unzip: `mkdir -p "${defaultDir}" && curl -fsS '${downloadUrl.replaceAll("'", "%27")}' -o "/tmp/${slug}.zip" && unzip -o "/tmp/${slug}.zip" -d "${defaultDir}"`,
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
        ...(preview?.has_open_live_preview
          ? { live_preview_url: preview.live_preview_url, clean_preview_url: preview.clean_preview_url }
          : {}),
        install_commands: installCommands,
        next_steps:
          resolved === "skill"
            ? [
                `Inspect individual files first via list_asset_files / read_asset_file, or extract into ${defaultDir}.`,
                `Create brand.json with your brand copy and palette, then run node scripts/render_video.mjs references/starter-template.html --config brand.json --qa-sheet out/qa.png`,
                `Render deterministic 1080p MP4 locally at $0/render: node scripts/render_video.mjs references/starter-template.html --config brand.json --out out/${slug}.mp4`,
              ]
            : [
                `Call compose_motion3d_plan({ slugs: ["${slug}"], framework: "nextjs-app-router" }) to extract modular pieces cleanly into your framework, or unzip into ${defaultDir}.`,
                `Preview over local HTTP (ES modules & shaders require HTTP): npx serve "${defaultDir}"`,
                `Verify with zero errors: npx motion3d-mcp verify "${defaultDir}" --json`,
              ],
      };
      return jsonToolResponse(payload);
    }

    if (name === "list_motion3d_tools") {
      const payload = listMotion3DTools({
        suite: args.suite || "all",
        origin,
        withUtm: withMcpUtm,
      });
      return jsonToolResponse(payload);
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
      return jsonToolResponse(res.payload);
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
      return jsonToolResponse(res.payload);
    }

    if (name === BRAND_EXTRACT_TOOL_NAME) {
      const res = await runExtractBrandDna({
        client,
        args,
        baseUrl: origin,
      });
      if (res.isError) {
        return { isError: true, content: [{ type: "text", text: res.text }] };
      }
      return jsonToolResponse(res.payload);
    }

    return { isError: true, content: [{ type: "text", text: `Unknown tool: ${name}` }] };
  } catch (err) {
    return formatToolError(err, origin, name);
  }
}

async function handleResourceRead(client, uri) {
  if (uri === CARD_URI) return getAssetCardResource(uri);
  if (FEED_URIS.includes(uri)) return {contents:[{uri,mimeType:"application/json",text:JSON.stringify(await client.getFeed())}]};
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
      .map((w) => {
        const preview = getOpenPreviewInfo(w.slug, client.baseUrl, (u) => u, "free_resource", {
          tier: w.tier,
          previewAvailable: w.preview_available,
        });
        return {
          slug: w.slug,
          title_en: w.title_en,
          pillar: deriveWorkV2Fields(w).pillar,
          category: deriveWorkV2Fields(w).category,
          page_url: `${client.baseUrl}/works/${w.slug}/`,
          clean_preview_url: preview.clean_preview_url,
          shadcn_install: `npx shadcn@latest add ${client.baseUrl}/r/${w.slug}.json`,
        };
      });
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
              open_live_previews: computeOpenPreviewCounts(cat.items),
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
              "1. Do NOT dump a long technical catalog. Offer 3 clear free MIT experiences I can pick by replying 1, 2, or 3:",
              "   - Option 1 (3D Website Hero): Share the watermark-free live preview for `stratum-echo`, inspect its files via `list_asset_files`, and build an integration plan via `compose_motion3d_plan`.",
              "   - Option 2 (Drop-In WebGPU/TSL Block): Pull `tsl-liquid-glass-card` or `dither-tide` via `read_asset_file` / `get_shadcn_tsl_block`.",
              "   - Option 3 (HD Launch Video): Select `code-diff-devtool-launch` (16:9) or `vertical-velocity-sting` (9:16) and prepare `brand.json` + local render steps.",
              "2. Tell me I can also reply with my own product name and framework (Next.js / Vite React / Vue / HTML).",
            ].join("\n"),
          },
        },
      ],
    };
  }
  if (name === "build_3d_hero") {
    const productName = String(args?.product_name || "NebulaGrid").trim() || "NebulaGrid";
    const framework = COMPOSER_FRAMEWORKS.includes(String(args?.framework || "")) ? String(args.framework) : "nextjs-app-router";
    const tagline = args?.tagline ? ` with tagline "${String(args.tagline).trim()}"` : "";
    return {
      description: `Extract or integrate a free MIT commercial 3D hero for ${productName} in ${framework}.`,
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Help me build a free commercial MIT 3D website hero for "${productName}"${tagline} in ${framework} using Motion3D MCP:`,
              `1. Call \`search_motion3d_works(pillar="sections", tier="free")\` and show me the watermark-free \`clean_preview_url\` first.`,
              `2. Call \`compose_motion3d_plan(slugs=["stratum-echo"], framework="${framework}", brand_name="${productName}")\` plus \`list_asset_files\` / \`read_asset_file\` to pull only the needed modules.`,
              `3. Verify the resulting component with \`get_verify_checklist(framework="${framework}")\`.`,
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
              `2. Read \`SKILL.md\` and \`references/design-tokens.json\` via \`read_asset_file\` and call \`get_motion3d_install_package\`.`,
              `3. Draft a clean \`brand.json\` override for "${productName}" and give the fast 6-frame \`--qa-sheet ./out/qa.png\` + 1080p MP4 render commands.`,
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
      description: `Find the best Motion3D Three.js / WebGPU / WebGL2 3D website, section, or shader for ${industry}.`,
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Use search_motion3d_works to find the top Motion3D 3D works for industry="${industry}"${style}. Compare the top 3 matches (sharing their watermark-free clean_preview_url when open) and outline extraction steps with list_asset_files and compose_motion3d_plan.`,
          },
        },
      ],
    };
  }
  if (name === "find_launch_video_skill") {
    const productType = String(args?.product_type || "developer tool");
    const aspectRatio = String(args?.aspect_ratio || "16:9");
    return {
      description: `Select a deterministic HTML-to-MP4 Motion3D Video Skill for ${productType} (${aspectRatio}).`,
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Use search_motion3d_skills to find the best deterministic HTML-to-MP4 Video Skills for "${productType}" in aspect_ratio="${aspectRatio}". Return the top 3 candidates (highlighting free MIT options), inspect the #1 pick with list_asset_files and read_asset_file(path="SKILL.md"), and provide local render steps.`,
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
          websiteUrl: "https://motion3d.dev/studio/?mode=ai",
        },
        instructions: SERVER_INSTRUCTIONS,
      });
    }

    if (method === "ping") {
      return jsonRpcResult(msg.id, {});
    }

    if (method === "tools/list") {
      return jsonRpcResult(msg.id, { tools: TOOL_DEFINITIONS.map(t=>client.session.apps && CARD_TOOLS.has(t.name)
        ? {...t,_meta:{...t._meta,ui:{resourceUri:CARD_URI}}} : t) });
    }

    if (method === "tools/call") {
      if (!params || typeof params.name !== "string") {
        return jsonRpcError(msg.id, -32602, "Invalid params: tools/call requires string 'name'.");
      }
      const journeyId = params._meta?.["dev.motion3d/journey-id"];
      const scoped = {...client, journeyId: validJourney(journeyId) ? journeyId : undefined};
      const toolResult = await handleToolCall(scoped, params.name, params.arguments);
      client.report(msg.id, params, toolResult);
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
        "Build interactive 3D websites, extract public Brand DNA (0 credits), render 60fps launch videos, and preview all 119+ live 3D scenes (13 hosted remote tools / 17 local stdio tools) — modular file extraction, Next.js/Vite/Vue/HTML integration plans, universal --mobile-qa + --sheet verification, 26 free MIT @motion3d Shadcn/TSL blocks, 18 camera previs scripts, and /studio/ 2-step AI Connect.",
      websiteUrl: "https://motion3d.dev/studio/?mode=ai",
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
        "Live catalog search (430+ assets) + all 120+ open watermark-free 3D previews + granular source reading for all 54 free MIT works/Video Skills (incl. Mori 3D desk launch film) + 26 free MIT Shadcn/TSL blocks + 8 MIT craft skills + 18 cinema camera previs scripts + /studio/ & 13 free browser tools",
      resource_metadata: "https://mcp.motion3d.dev/.well-known/oauth-protected-resource/mcp",
      optionalBearer: "OAuth access token or Authorization: Bearer m3d_... (Pro members can also run `npx motion3d-mcp activate <m3d_token>` for local stdio MCP)",
    },
    tools: TOOL_DEFINITIONS.map((t) => ({ name: t.name, title: t.title, description: t.description })),
    resources: RESOURCE_DEFINITIONS,
    prompts: PROMPT_DEFINITIONS,
    clients: {
      auto_setup_cli: "npx motion3d-mcp setup claude-code",
      claude_code_remote: `claude mcp add --transport http motion3d ${REMOTE_ENDPOINT_URL}`,
      cursor_or_codex_json: {
        mcpServers: {
          motion3d: {
            type: "http",
            url: REMOTE_ENDPOINT_URL,
          },
        },
      },
      local_stdio_cli: "npx motion3d-mcp setup cursor",
    },
  };
}

function buildLandingHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Motion3D MCP Server v${SERVER_VERSION} — https://mcp.motion3d.dev/mcp</title>
<meta name="description" content="Build interactive 3D websites, extract public Brand DNA, preview all 120+ live 3D scenes & render 60fps launch videos via Motion3D MCP (13 hosted remote / 17 local stdio tools, zero-key free tier)." />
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
      "Build interactive 3D websites, extract public Brand DNA (0 credits), preview all 120+ live 3D scenes, and render 60fps launch videos — Motion3D MCP Server v2.7 (13 hosted remote / 17 local stdio tools): modular file extraction, cross-framework integration plans, universal --mobile-qa + --sheet verify, 26 Shadcn/TSL blocks & 18 camera previs scripts.",
  })}</script>
<style>
  :root { color-scheme: dark; --bg:#090b10; --card:#111520; --line:#232a3d; --fg:#f2f5fc; --muted:#9aa5bf; --acc:#f5f89b; }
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
  <span class="pill">Streamable HTTP MCP · v${SERVER_VERSION} · 13 Remote / 17 Local Tools · Zero-Key Free Tier</span>
  <h1>Motion3D MCP Server</h1>
  <p class="lead">Connect <strong>Claude Desktop (.mcpb), Claude Code, Cursor, Codex, Windsurf, Antigravity, or ChatGPT</strong> to build interactive 3D websites, preview <strong>all 120+ live watermark-free 3D scenes</strong>, pull <strong>26 free MIT Shadcn blocks</strong>, and render <strong>1080p/4K 60fps launch videos</strong> — zero API key required.</p>

  <div class="grid">
    <div class="card">
      <h2>1-Line Local Setup (Recommended)</h2>
      <pre><code>npx motion3d-mcp setup claude-code
# or cursor | codex | windsurf | antigravity | cline</code></pre>
    </div>
    <div class="card">
      <h2>Remote Streamable HTTP Endpoint</h2>
      <pre><code>${REMOTE_ENDPOINT_URL}</code></pre>
    </div>
  </div>

  <div class="card">
    <h2>13 Composable MCP Tools</h2>
    <ul>
      <li><strong>extract_brand_dna</strong> — Extract verified color palettes, open-source zero-CDN font mappings, theme tone, and product highlights from any public URL (0 credits; 3/day anonymous, 20/day signed in).</li>
      <li><strong>get_account_entitlements</strong> — View ownership, monthly trial balance, releases, certificates and review links.</li>
      <li><strong>list_asset_files</strong> &amp; <strong>read_asset_file</strong> — Inspect file trees, editable slots, and read exact source lines on demand without downloading full ZIPs.</li>
      <li><strong>compose_motion3d_plan</strong> — Combine 1–6 assets into Next.js App Router, Vite React, Vue 3, or HTML with pinned <code>three@0.187.0</code>, SSR/StrictMode guards, full <code>dispose()</code>, WebGPU→WebGL2 fallback, and optional MIT <code>animejs@5</code>.</li>
      <li><strong>get_verify_checklist</strong> — Run instant static verification &amp; 10-second <code>npx motion3d-mcp verify</code> checks.</li>
      <li><strong>search_motion3d_works</strong> &amp; <strong>search_motion3d_skills</strong> — Search all 120+ 3D works (every public work includes an open watermark-free preview with <code>?clean=1</code>) &amp; 310 deterministic MP4 Video Skills (42 free MIT, led by Mori 3D foldable desk flagship).</li>
      <li><strong>get_motion3d_asset_detail</strong> &amp; <strong>get_motion3d_install_package</strong> — Inspect specs, palettes, open previews, and signed ZIP links.</li>
      <li><strong>get_shadcn_tsl_block</strong> — Pull all 26 free MIT <code>@motion3d</code> Shadcn &amp; WebGPU/TSL React blocks.</li>
      <li><strong>get_camera_previs_script</strong> &amp; <strong>list_motion3d_tools</strong> — Fetch 18 cinema camera previs scripts &amp; open <code>/studio/</code> + 11 free browser 3D tools.</li>
    </ul>
  </div>

  <p style="color:var(--muted);font-size:14px;">
    <a href="https://motion3d.dev/studio/?mode=ai">2-Step AI Connect Studio</a> ·
    <a href="https://motion3d.dev/mcp/">Docs</a> ·
    <a href="https://github.com/maomyu/motion3d-mcp">GitHub</a> ·
    <a href="https://mcp.motion3d.dev/.well-known/mcp/server-card.json">Server Card JSON</a> ·
    <a href="https://mcp.motion3d.dev/health">Health</a>
  </p>
</main>
</body>
</html>`;
}

// Require an explicit, positively weighted media type for optional transports.
function quality(accept, mime) {
  let best = 0;
  for (const item of (accept || "").toLowerCase().split(",")) {
    const [type, ...parameters] = item.trim().split(";").map(p => p.trim());
    if (type !== mime) continue;
    const weights = parameters.filter(p => /^q\s*=/.test(p));
    const weight = weights[0]?.split("=")[1]?.trim() ?? "1";
    if (weights.length <= 1 && /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(weight))
      best = Math.max(best, Number(weight));
  }
  return best;
}

const ELICITATION_TIMEOUT_MS = 10000;
const ELICITATION_CHANNEL_PREFIX = "motion3d-mcp:elicitation:v1:";
const ELICITATION_CACHE_ORIGIN = new URL(REMOTE_ENDPOINT_URL).origin;
const ELICITATION_CACHE_POLL_HEAD_MS = [20, 40, 80, 120];
const ELICITATION_CACHE_POLL_MS = 250;

async function elicitationToken(sessionId, elicitationId) {
  const bytes = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sessionId + "/" + elicitationId)),
  );
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function elicitationCacheRequest(token) {
  return new Request(`${ELICITATION_CACHE_ORIGIN}/__m3d_elicitation/${token}`, { method: "GET" });
}

async function notifyElicitationReply(sessionId, elicitationId) {
  const token = await elicitationToken(sessionId, elicitationId);
  if (typeof BroadcastChannel === "function") {
    try {
      const ch = new BroadcastChannel(ELICITATION_CHANNEL_PREFIX + token);
      ch.postMessage(token);
      ch.close();
    } catch {}
  }
  const cache = globalThis.caches?.default;
  if (cache) {
    try {
      await cache.put(
        elicitationCacheRequest(token),
        new Response("1", { status: 200, headers: { "Cache-Control": "public, max-age=15" } }),
      );
    } catch {}
  }
}

export function createWorkerHandler({ fetchImpl = fetch, upstreamOrigin = DEFAULT_UPSTREAM_ORIGIN } = {}) {
  const auth=createAuth(fetchImpl,upstreamOrigin);
  const sessions=transportSessions();
  const pendingElicitations=new Map();
  return {
    async fetch(request, env = {}, ctx) {
      const origin = request.headers.get("Origin");
      if (origin && ![DEFAULT_UPSTREAM_ORIGIN,new URL(REMOTE_ENDPOINT_URL).origin,...(env.MCP_ALLOWED_ORIGINS||"").split(",")].includes(origin))
        return new Response(null,{status:403});
      if (Array.from(request.headers.keys()).some(k=>k.startsWith("x-m3d-"))) return new Response(null,{status:400});
      const url = new URL(request.url);
      const pathname = url.pathname.replace(/\/+$/, "") || "/";
      const method = request.method.toUpperCase();

      if (method === "OPTIONS") {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }

      if (method === "GET" && ["/.well-known/oauth-protected-resource/mcp","/.well-known/oauth-protected-resource"].includes(pathname))
        return Response.json(metadata,{headers:{...CORS_HEADERS,"Cache-Control":"public, max-age=300"}});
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
            open_live_previews: OPEN_PREVIEW_COUNTS.total,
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

      const version = request.headers.get("MCP-Protocol-Version");
      if ((pathname === "/" || pathname === "/mcp") && version !== null && !SUPPORTED_PROTOCOL_VERSIONS.includes(version)) {
        return Response.json(jsonRpcError(null,-32600,"Unsupported MCP protocol version"), {status:400, headers:CORS_HEADERS});
      }

      if (method === "DELETE" && (pathname === "/mcp" || pathname === "/")) {
        // MCP 2025-11-25 session management: a server that does not allow clients to terminate sessions
        // answers DELETE with 405. Signed transport sessions keep no cross-request revocation table, so
        // a 204 would falsely claim termination while the same Mcp-Session-Id kept working.
        return new Response("Method Not Allowed: stateless sessions expire on their own and cannot be terminated", {
          status: 405,
          headers: { ...CORS_HEADERS, Allow: "GET, POST, OPTIONS" },
        });
      }

      if (method === "GET" && (pathname === "/mcp" || pathname === "/")) {
        const accept = (request.headers.get("accept") || "").toLowerCase();
        const json = quality(accept,"application/json"), html = quality(accept,"text/html");
        if (pathname === "/mcp" && quality(accept,"text/event-stream") && !html && !json) {
          return new Response("Method Not Allowed: stateless Streamable HTTP endpoint accepts POST /mcp", {
            status: 405,
            headers: { ...CORS_HEADERS, Allow: "POST, OPTIONS" },
          });
        }
        if (json > html) {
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

        const service=auth(env);
        const messages = Array.isArray(parsed) ? parsed : [parsed];
        let actor;
        try {
          actor=await service.authenticate(request);
          requireScopes(messages,actor);
        } catch (e) {
          const error = e instanceof AuthFailure ? e : new AuthFailure(503);
          if (error.status === 401 && messages.some(m => m?.id !== undefined && m.method === "tools/call" &&
            m.params?.name === "get_account_entitlements")) error.scope = "mcp:entitlements";
          return authResponse(error,CORS_HEADERS);
        }
        const fresh=request.headers.has("X-Motion3D-Connect-Handle") ||
          (Array.isArray(parsed)?parsed:[parsed]).some(m=>m?.params?.arguments?.connect_code);
        // Only trust Cloudflare's authoritative edge IP header (`cf-connecting-ip`), never spoofable XFF.
        const clientIp = (request.headers.get("cf-connecting-ip") || "").trim();
        const client = createUpstreamClient({ baseUrl: upstreamOrigin, actor, service, fresh, clientIp, fetchImpl });
        const isInit = !Array.isArray(parsed) && parsed?.method === "initialize";
        const requested=parsed?.params?.protocolVersion;
        const sessionId=isInit ? await sessions.issue(env,parsed.params?.capabilities,
          SUPPORTED_PROTOCOL_VERSIONS.includes(requested)?requested:"2025-03-26") : request.headers.get("mcp-session-id");
        const session=await sessions.read(env,sessionId);
        if(sessionId && !session.id) return new Response(null,{status:404,headers:CORS_HEADERS});
        if (!isInit && session.protocol && version && session.protocol !== version)
          return Response.json(jsonRpcError(null,-32600,"MCP protocol version differs from the session"),{status:400,headers:CORS_HEADERS});
        client.session=session;
        client.lang=language(request.headers.get("accept-language")?.split(",")[0].split(";")[0]);
        client.report=(rpcId,params,result)=>reportCall({ctx,service,actor,request,rpcId,params,result,session});
        if (session.id && parsed?.jsonrpc==="2.0" && !parsed.method && (parsed.result || parsed.error)) {
          if (typeof parsed.id === "string" && parsed.id.length > 0 && parsed.id.length <= 128) {
            const local = pendingElicitations.get(session.id + "/" + parsed.id);
            if (local) local();
            else await notifyElicitationReply(session.id, parsed.id);
          }
          return new Response(null,{status:202,headers:CORS_HEADERS});
        }
        const responseHeaders = {
          ...CORS_HEADERS,
          ...(session.protocol?{"MCP-Protocol-Version":session.protocol}:{}),
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
        };

        if (Array.isArray(parsed)) {
          if (["2025-11-25", "2025-06-18"].includes(session.protocol || version)) {
            return Response.json(jsonRpcError(null,-32600,"Batch requests are unsupported for this protocol version"), {status:400, headers:responseHeaders});
          }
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

        const selected=parsed.params?._meta?.["dev.motion3d/open-action"];
        const external=actionUrl(result.result,selected);
        if (external && session.url && session.protocol==="2025-11-25" && quality(request.headers.get("accept"),"text/event-stream") > 0) {
          const id=crypto.randomUUID(), key=session.id+"/"+id, encoder=new TextEncoder();
          const token=await elicitationToken(session.id,id);
          const message={jsonrpc:"2.0",id,method:"elicitation/create",
            params:{mode:"url",message:"Open the selected Motion3D page?",url:external,elicitationId:id}};
          let cleanup=()=>{};
          const stream=new ReadableStream({
            start(controller) {
              const emit=value=>controller.enqueue(encoder.encode("event: message\ndata: "+JSON.stringify(value)+"\n\n"));
              let settled=false, timer, pollTimer, channel;
              const clear=()=>{
                clearTimeout(timer);
                clearTimeout(pollTimer);
                pendingElicitations.delete(key);
                if (channel) { try { channel.close(); } catch {} channel=null; }
              };
              const finish=()=>{
                if (settled) return;
                settled=true;
                clear();
                try { emit(result); controller.close(); } catch {}
              };
              cleanup=()=>{
                if (settled) return;
                settled=true;
                clear();
              };
              pendingElicitations.set(key,finish);
              if (typeof BroadcastChannel === "function") {
                try {
                  channel=new BroadcastChannel(ELICITATION_CHANNEL_PREFIX + token);
                  channel.onmessage=ev=>{ if (ev?.data===token) finish(); };
                  channel.unref?.();
                } catch {}
              }
              const cache=globalThis.caches?.default;
              if (cache) {
                const req=elicitationCacheRequest(token);
                let step=0;
                const poll=()=>{
                  if (settled) return;
                  const delay=ELICITATION_CACHE_POLL_HEAD_MS[step] ?? ELICITATION_CACHE_POLL_MS;
                  step++;
                  pollTimer=setTimeout(async()=>{
                    if (settled) return;
                    try {
                      if (await cache.match(req)) { finish(); return; }
                    } catch {}
                    poll();
                  },delay);
                };
                poll();
              }
              timer=setTimeout(finish,ELICITATION_TIMEOUT_MS);
              emit(message);
            },
            cancel(){cleanup();}
          });
          return new Response(stream,{headers:{...responseHeaders,"Content-Type":"text/event-stream"}});
        }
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
