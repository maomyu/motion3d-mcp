/**
 * Motion3D Pillar 1 — Granular Source Inspect & Extract (`list_asset_files`, `read_asset_file`)
 * ----------------------------------------------------------------------------
 * Runtime-agnostic (zero Node-only APIs): shared by BOTH Local Stdio MCP and
 * Remote Cloudflare Worker (`https://mcp.motion3d.dev/mcp`).
 *
 * Security Invariants (ZERO TOLERANCE):
 *  1. Free MIT works (12), Free Video Skills (41), Free @motion3d Shadcn/TSL blocks (26),
 *     and Free MIT Craft/Design Skills (8) are readable anonymously with zero API key.
 *  2. Non-free Pro works & Pro Video Skills FAIL CLOSED: without a valid entitled Pro
 *     token verified by upstream, ZERO bytes of Pro source, Pro teasers, or Pro file
 *     trees are ever returned (returns AUTH_REQUIRED / MEMBERSHIP_REQUIRED + open
 *     preview link if in the 32-item whitelist + `npx motion3d-mcp activate` guide).
 *  3. Strict path validation blocks `..`, double-encoded `%2e%2e`, backslashes, null
 *     bytes, absolute paths, drive letters, dotfiles/secrets (`.env`, `.git`, etc.),
 *     and binary files. Only exact allowlisted asset files are readable.
 */

import { getOpenPreviewInfo } from "./open-previews.js";
import { normalizeRegistryBlockName, isTslRegistryBlock } from "./tools-registry.js";
import { parseZipEntriesAsync } from "./zip-portable.js";

export const INSPECT_ASSET_TYPES = ["auto", "work", "skill", "block"];
export const MAX_LINES_PER_READ = 300;
export const MAX_BYTES_PER_READ = 48_000;

const UTF8_ENCODER = new TextEncoder();
const SLUG_RE = /^[a-z0-9][a-z0-9-_]{0,120}$/i;

const ALLOWED_TEXT_EXTS = new Set([
  "js", "mjs", "cjs", "ts", "tsx", "jsx",
  "html", "htm", "css", "scss",
  "glsl", "vert", "frag", "wgsl",
  "json", "md", "txt", "yaml", "yml", "svg", "py", "toml", "sh",
]);

const BLOCKED_BINARY_EXTS = new Set([
  "png", "jpg", "jpeg", "webp", "gif", "bmp", "ico", "avif",
  "mp4", "webm", "mov", "avi", "mkv", "mp3", "wav", "ogg",
  "glb", "gltf", "bin", "splat", "spz", "ply", "obj", "fbx",
  "woff", "woff2", "ttf", "otf", "eot",
  "zip", "tar", "gz", "tgz", "7z", "rar",
  "wasm", "pdf", "exr", "hdr", "exe", "dll", "so", "dylib",
]);

const SENSITIVE_SEGMENT_RE = /^(?:\.env(?:\..+)?|\.git|\.svn|\.ssh|\.npmrc|\.pypirc|\.netrc|\.aws|\.htpasswd|id_rsa|id_ed25519|secrets?|credentials?|passwd|shadow|node_modules|package-lock\.json)$/i;

export function isValidSlug(rawSlug) {
  const s = String(rawSlug || "").trim();
  if (!s || s.includes("..") || s.includes("/") || s.includes("\\") || s.includes("\0")) return false;
  return SLUG_RE.test(s);
}

/**
 * Strictly validates & normalizes an asset-relative file path.
 * Rejects traversal (`..`, `%2e%2e`, `%252e%252e`), backslashes, null bytes,
 * absolute paths, drive prefixes, dotfiles/secrets, and binary files.
 */
export function validateAssetRelativePath(rawPath) {
  if (typeof rawPath !== "string") {
    return { ok: false, code: "INVALID_PATH", error: "File path must be a non-empty string." };
  }
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.length > 240) {
    return { ok: false, code: "INVALID_PATH", error: "File path is empty or exceeds maximum length (240 chars)." };
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed) || trimmed.includes("\\")) {
    return { ok: false, code: "INVALID_PATH", error: "Path traversal / control characters / backslashes are forbidden." };
  }

  // Iteratively decode URI escapes (up to 4 passes) to catch %2e%2e / %252e%252e / %5c / %00 tricks
  let decoded = trimmed;
  for (let pass = 0; pass < 4; pass++) {
    if (!decoded.includes("%")) break;
    let next;
    try {
      next = decodeURIComponent(decoded);
    } catch {
      return { ok: false, code: "INVALID_PATH", error: "Malformed percent-encoding in file path rejected." };
    }
    if (next === decoded) break;
    decoded = next;
  }

  // Reject any residual percent-encoding (e.g., 5x+ nested %252525252e attempts) immediately
  if (decoded.includes("%")) {
    return {
      ok: false,
      code: "INVALID_PATH",
      error: `Unsafe path "${trimmed}" rejected: residual percent-encoding is forbidden.`,
    };
  }

  if (
    /[\x00-\x1f\x7f]/.test(decoded) ||
    decoded.includes("\\") ||
    decoded.includes("..") ||
    decoded.startsWith("/") ||
    decoded.startsWith("~") ||
    /^[a-zA-Z]:/.test(decoded) ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(decoded) ||
    decoded.includes("?") ||
    decoded.includes("#")
  ) {
    return {
      ok: false,
      code: "INVALID_PATH",
      error: `Unsafe path "${trimmed}" rejected: path traversal, absolute paths, and escape bypasses are blocked.`,
    };
  }

  const normalized = decoded.replace(/^\/+/, "");
  const segments = normalized.split("/");
  if (segments.length === 0 || segments.some((seg) => !seg || seg === "." || seg === "..")) {
    return { ok: false, code: "INVALID_PATH", error: `Invalid path segments in "${trimmed}".` };
  }

  for (const seg of segments) {
    if (seg.startsWith(".") || SENSITIVE_SEGMENT_RE.test(seg)) {
      return {
        ok: false,
        code: "INVALID_PATH",
        error: `Access to hidden/system/secret file "${trimmed}" is forbidden.`,
      };
    }
  }

  const baseName = segments[segments.length - 1];
  const extMatch = baseName.match(/\.([a-z0-9]+)$/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : "";

  if (ext && BLOCKED_BINARY_EXTS.has(ext)) {
    return {
      ok: false,
      code: "BINARY_FILE_BLOCKED",
      error: `Binary/media file "${normalized}" cannot be read as source text. Read core source files (.js, .ts, .tsx, .glsl, .wgsl, .html, .css, .md, .json) instead.`,
    };
  }

  const isAllowedExact = baseName === "LICENSE";
  if (!isAllowedExact && (!ext || !ALLOWED_TEXT_EXTS.has(ext))) {
    return {
      ok: false,
      code: "UNSUPPORTED_FILE_TYPE",
      error: `File "${normalized}" is not an allowlisted text source file.`,
    };
  }

  return { ok: true, path: normalized, ext: ext || "txt" };
}

export function isReadableTextPath(relPath) {
  return validateAssetRelativePath(relPath).ok;
}

/**
 * Classifies an asset file into clean semantic module tags so Coding Agents can
 * pick only the exact files they need without burning context tokens.
 */
export function classifyModuleTag(relPath, contentHint = "") {
  const p = String(relPath || "").toLowerCase();
  const c = String(contentHint || "").slice(0, 4000);

  if (/(^|\/)scripts\/render[_-].*\.(mjs|js|py)$/.test(p) || /render-4k-mp4\.mjs$/.test(p)) {
    return "render-script";
  }
  if (/\.glsl$|\.vert$|\.frag$|\.wgsl$|shader/i.test(p)) {
    return /three\/tsl|\bwgsl\b|webgpurenderer/i.test(c) || /tsl/i.test(p) ? "tsl" : "shader";
  }
  if (/tsl-|webgpu/i.test(p) || /three\/tsl|three\/webgpu/.test(c)) {
    return "tsl";
  }
  if (/design-tokens\.json$|brand\.json$|tokens\.(json|css|js)$|editions\.js$/.test(p)) {
    return "tokens";
  }
  if (/skill\.md$|shot-grammar\.md$|prompt-en\.txt$|guide-zh\.md$|references\/.*\.md$|openai\.yaml$|license$/i.test(p)) {
    return "skill-doc";
  }
  if (/motion|timeline|cloth|solver|physics|interaction|camera|previs|anime/i.test(p)) {
    return "motion";
  }
  if (/\.css$|\.scss$/.test(p)) {
    return "style";
  }
  if (/\.(tsx|jsx)$/.test(p)) {
    return "component";
  }
  if (/index\.html$|starter-template\.html$|main\.js$|app\.js$|stage\.js$|scene|geometry|renderer|volumetric/i.test(p)) {
    return "scene";
  }
  return "source";
}

export function detectLanguage(relPath) {
  const ext = (String(relPath || "").match(/\.([a-z0-9]+)$/i)?.[1] || "").toLowerCase();
  const map = {
    js: "javascript",
    mjs: "javascript",
    cjs: "javascript",
    ts: "typescript",
    tsx: "tsx",
    jsx: "jsx",
    html: "html",
    htm: "html",
    css: "css",
    scss: "scss",
    glsl: "glsl",
    vert: "glsl",
    frag: "glsl",
    wgsl: "wgsl",
    json: "json",
    md: "markdown",
    txt: "text",
    yaml: "yaml",
    yml: "yaml",
    svg: "svg",
    py: "python",
    toml: "toml",
    sh: "bash",
  };
  return map[ext] || "text";
}

function buildEditableSlotSummary(assetType, slug, meta = {}, fileEntries = []) {
  const paths = fileEntries.map((f) => f.path);
  const slots = [];

  if (assetType === "skill") {
    slots.push(
      {
        slot: "brand_config",
        where: paths.find((p) => /design-tokens\.json$/i.test(p)) || "brand.json (passed via --config)",
        description: "Brand name, headline, subtitle, KPI metrics, CTA URL, and color palette override without editing render math.",
      },
      {
        slot: "shot_grammar_and_timing",
        where: paths.find((p) => /shot-grammar\.md$/i.test(p)) || "SKILL.md",
        description: "Beat durations, typography cadence, and palette presets (3 curated palettes included).",
      },
      {
        slot: "template_scene_skeleton",
        where: paths.find((p) => /starter-template\.html$/i.test(p)) || "references/starter-template.html",
        description: "Deterministic window.__KINO_RENDER__.seek(t) scene (preserve seek(t) purity: max_diff === 0).",
      }
    );
  } else if (assetType === "block") {
    const compFile = paths.find((p) => /\.(tsx|jsx)$/i.test(p)) || paths[0] || `motion3d/${slug}.tsx`;
    slots.push(
      {
        slot: "component_props_and_theme",
        where: compFile,
        description: "Component props (className, palette/accent colors, speed/intensity uniforms, children overlay).",
      },
      {
        slot: "shader_uniforms_and_fallback",
        where: compFile,
        description: "Color/intensity uniform values safe to tune; preserve DPR <= 2 clamp, visibility pause, and dispose() cleanup.",
      }
    );
  } else if (assetType === "agent-skill") {
    slots.push({
      slot: "workflow_rules",
      where: "SKILL.md",
      description: "Reusable MIT engineering skill instructions & reference templates for your Coding Agent.",
    });
  } else {
    const htmlFile = paths.find((p) => /index\.html$/i.test(p)) || "index.html";
    const cssFile = paths.find((p) => /styles.*\.css$/i.test(p)) || "styles.css";
    const jsFile = paths.find((p) => /main\.js$|app\.js$/i.test(p)) || paths.find((p) => /\.js$/i.test(p)) || "js/main.js";
    slots.push(
      {
        slot: "brand_copy_and_cta",
        where: htmlFile,
        description: "Hero title, brand wordmark, kicker, subheadline, section copy, and CTA links.",
      },
      {
        slot: "palette_and_css_tokens",
        where: cssFile,
        description: `Color tokens & typography variables${Array.isArray(meta.palette) && meta.palette.length ? ` (current palette: ${meta.palette.slice(0, 5).join(", ")})` : ""}.`,
      },
      {
        slot: "scene_accent_and_assets",
        where: jsFile,
        description: "3D light tint, material accent colors, optional .glb/texture paths, and camera target (preserve renderer & dispose lifecycle).",
      }
    );
  }

  return slots;
}

function extractFileEditableHints(content, moduleTag) {
  const hints = [];
  const lines = String(content || "").split(/\r?\n/);
  for (let i = 0; i < lines.length && hints.length < 8; i++) {
    const line = lines[i];
    if (moduleTag === "style" && /--[a-z0-9-]+\s*:\s*#[0-9a-f]{3,8}/i.test(line)) {
      hints.push({ line: i + 1, kind: "color-token", preview: line.trim().slice(0, 100) });
    } else if (moduleTag === "tokens" && /"(brand|title|accent|bg|ink|palette|headline)"\s*:/i.test(line)) {
      hints.push({ line: i + 1, kind: "config-token", preview: line.trim().slice(0, 100) });
    } else if (/<(h1|title)\b[^>]*>/i.test(line)) {
      hints.push({ line: i + 1, kind: "headline-copy", preview: line.trim().slice(0, 100) });
    } else if (/\b(CONFIG|BRAND|PALETTE|DEFAULT_CONFIG)\s*=/.test(line)) {
      hints.push({ line: i + 1, kind: "config-object", preview: line.trim().slice(0, 100) });
    } else if (/export\s+(default\s+)?function\s+[A-Z]/.test(line)) {
      hints.push({ line: i + 1, kind: "component-entry", preview: line.trim().slice(0, 100) });
    }
  }
  return hints;
}

function buildProGateError({ slug, type, code, message, origin, withUtm, campaign = "pro_source_gate" }) {
  const baseOrigin = String(origin || "https://motion3d.dev").replace(/\/+$/, "");
  const previewInfo = type === "work" ? getOpenPreviewInfo(slug, baseOrigin, withUtm, campaign) : null;
  const pageUrl = withUtm(`${baseOrigin}/${type === "skill" ? "skills" : "works"}/${slug}/`, campaign);
  const upgradeUrl = withUtm(`${baseOrigin}/plans/`, campaign);

  const errorPayload = {
    ok: false,
    authorized: false,
    error_code: code,
    slug,
    type,
    is_free: false,
    message,
    page_url: pageUrl,
    ...(previewInfo?.has_open_live_preview
      ? {
          has_open_live_preview: true,
          live_preview_url: previewInfo.live_preview_url,
          clean_preview_url: previewInfo.clean_preview_url,
          preview_note: "This flagship Pro work has a free watermark-free fullscreen interactive preview you can inspect in your browser before unlocking source.",
        }
      : {
          has_open_live_preview: false,
          live_preview_url: null,
          clean_preview_url: null,
        }),
    upgrade_url: upgradeUrl,
    how_to_unlock: {
      cli_activate: "npx motion3d-mcp activate <m3d_your_token>",
      cli_status: "npx motion3d-mcp status",
      env_var: "MOTION3D_API_KEY=m3d_...",
      remote_header: "Authorization: Bearer m3d_...",
      token_portal: withUtm(`${baseOrigin}/`, campaign),
    },
  };

  return {
    isError: true,
    errorPayload,
    text: JSON.stringify(errorPayload, null, 2),
  };
}

const INLINE_TRUNCATION_RE = /\/\*\s*\.\.\.\s*truncated in inline viewer/i;

function isInlineViewerTruncated(text) {
  return typeof text === "string" && INLINE_TRUNCATION_RE.test(text);
}

async function fetchAgentSkillsList(client, cat) {
  if (Array.isArray(cat?.agent_skills) && cat.agent_skills.length > 0) {
    return cat.agent_skills;
  }
  if (typeof client.getAgentSkills === "function") {
    try {
      const data = await client.getAgentSkills();
      if (Array.isArray(data)) return data;
      if (Array.isArray(data?.items)) return data.items;
      if (Array.isArray(data?.skills)) return data.skills;
      if (Array.isArray(data?.agent_skills)) return data.agent_skills;
    } catch {}
  }
  return [];
}

/**
 * Resolves an asset slug across live catalog (works, video skills, MIT agent_skills)
 * and the public free MIT Shadcn/TSL registry (`/r/registry.json`).
 */
async function resolveInspectTarget(client, rawSlug, requestedType = "auto", { origin, withUtm = (u) => u } = {}) {
  const baseOrigin = String(origin || client?.baseUrl || "https://motion3d.dev").replace(/\/+$/, "");
  const normalizedRaw = normalizeRegistryBlockName(rawSlug);
  if (!isValidSlug(normalizedRaw)) {
    return {
      error: {
        isError: true,
        text: JSON.stringify(
          {
            ok: false,
            error_code: "INVALID_SLUG",
            message: `Invalid asset slug "${rawSlug}". Slugs may only contain lowercase letters, numbers, hyphens, and underscores.`,
          },
          null,
          2
        ),
      },
    };
  }
  const slug = normalizedRaw.toLowerCase();

  const reqType = INSPECT_ASSET_TYPES.includes(String(requestedType || "auto").toLowerCase())
    ? String(requestedType || "auto").toLowerCase()
    : "auto";

  // Explicitly requested Shadcn/TSL block: check registry & ensure it is NOT a gated Pro work masquerade
  if (reqType === "block") {
    try {
      const blockItem = await client.getShadcnBlock(slug);
      if (blockItem && Array.isArray(blockItem.files)) {
        return { kind: "block", slug: blockItem.name || slug, isFree: true, blockItem };
      }
    } catch (err) {
      if (err?.code === "INVALID_API_KEY" || err?.status === 401 || err?.status === 403) {
        return {
          error: buildProGateError({
            slug,
            type: "work",
            code: err.code || "INVALID_API_KEY",
            message: err.message || "Authentication failed (INVALID_API_KEY).",
            origin: baseOrigin,
            withUtm,
            campaign: "auth_retry",
          }),
        };
      }
      if (err?.status !== 404) throw err;
    }
    // Check if caller passed a Pro work slug with type="block" -> return Pro gate cleanly
    let cat = {};
    try {
      cat = await client.getCatalog();
    } catch (err) {
      if (err?.code === "INVALID_API_KEY" || err?.status === 401 || err?.status === 403) {
        return {
          error: buildProGateError({
            slug,
            type: "work",
            code: err.code || "INVALID_API_KEY",
            message: err.message || "Authentication failed (INVALID_API_KEY).",
            origin: baseOrigin,
            withUtm,
            campaign: "auth_retry",
          }),
        };
      }
    }
    const proWork = (cat.items || []).find((w) => String(w.slug || "").toLowerCase() === slug && w.tier !== "free");
    if (proWork) {
      return { kind: "work", slug: proWork.slug, isFree: false, catalogItem: proWork };
    }
    return {
      error: {
        isError: true,
        text: JSON.stringify(
          {
            ok: false,
            error_code: "NOT_FOUND",
            message: `Shadcn/TSL block "${slug}" not found in /r/registry.json. Call get_shadcn_tsl_block() to list all 26 free MIT blocks.`,
          },
          null,
          2
        ),
      },
    };
  }

  let cat;
  try {
    cat = await client.getCatalog();
  } catch (err) {
    if (err?.code === "INVALID_API_KEY" || err?.status === 401 || err?.status === 403) {
      return {
        error: buildProGateError({
          slug,
          type: reqType === "skill" ? "skill" : "work",
          code: err.code || "INVALID_API_KEY",
          message: err.message || "Authentication failed (INVALID_API_KEY). Rotate or re-activate your Motion3D API Token.",
          origin: baseOrigin,
          withUtm,
          campaign: "auth_retry",
        }),
      };
    }
    throw err;
  }

  const workItem = (cat.items || []).find((w) => String(w.slug || "").toLowerCase() === slug);
  const skillItem = (cat.skills || []).find((s) => String(s.slug || "").toLowerCase() === slug);
  let agentSkillItem = null;
  if (!workItem && !skillItem) {
    const agentSkills = await fetchAgentSkillsList(client, cat);
    agentSkillItem = agentSkills.find((a) => String(a.slug || "").toLowerCase() === slug) || null;
  }

  if (reqType === "work") {
    if (workItem) {
      return { kind: "work", slug: workItem.slug, isFree: workItem.tier === "free", catalogItem: workItem };
    }
    return {
      error: {
        isError: true,
        text: JSON.stringify(
          {
            ok: false,
            error_code: "NOT_FOUND",
            message: `3D work "${slug}" not found in live catalog. Call search_motion3d_works to find valid slugs.`,
          },
          null,
          2
        ),
      },
    };
  }

  if (reqType === "skill") {
    if (skillItem) {
      const isFree = skillItem.access_level === "free" || skillItem.tier === "free";
      return { kind: "skill", slug: skillItem.slug, isFree, catalogItem: skillItem };
    }
    if (agentSkillItem) {
      return { kind: "agent-skill", slug: agentSkillItem.slug, isFree: true, catalogItem: agentSkillItem };
    }
    return {
      error: {
        isError: true,
        text: JSON.stringify(
          {
            ok: false,
            error_code: "NOT_FOUND",
            message: `Skill "${slug}" not found in live catalog. Call search_motion3d_skills to find valid slugs.`,
          },
          null,
          2
        ),
      },
    };
  }

  // Auto resolution order: TSL/Shadcn block if prefixed `tsl-`, then work, then video skill, then agent skill, then any Shadcn block
  if (/^tsl-/i.test(slug)) {
    try {
      const blockItem = await client.getShadcnBlock(slug);
      if (blockItem && Array.isArray(blockItem.files)) {
        return { kind: "block", slug: blockItem.name || slug, isFree: true, blockItem };
      }
    } catch (err) {
      if (err?.status !== 404) throw err;
    }
  }
  if (workItem) {
    return { kind: "work", slug: workItem.slug, isFree: workItem.tier === "free", catalogItem: workItem };
  }
  if (skillItem) {
    const isFree = skillItem.access_level === "free" || skillItem.tier === "free";
    return { kind: "skill", slug: skillItem.slug, isFree, catalogItem: skillItem };
  }
  if (agentSkillItem) {
    return { kind: "agent-skill", slug: agentSkillItem.slug, isFree: true, catalogItem: agentSkillItem };
  }

  try {
    const blockItem = await client.getShadcnBlock(slug);
    if (blockItem && Array.isArray(blockItem.files)) {
      return { kind: "block", slug: blockItem.name || slug, isFree: true, blockItem };
    }
  } catch (err) {
    if (err?.status !== 404) throw err;
  }

  return {
    error: {
      isError: true,
      text: JSON.stringify(
        {
          ok: false,
          error_code: "NOT_FOUND",
          message: `Asset "${slug}" was not found in works, video skills, MIT craft skills, or Shadcn/TSL blocks.`,
        },
        null,
        2
      ),
    },
  };
}

/**
 * Verifies entitlement for work/skill strictly BEFORE returning any file tree or source.
 * Guarantees 0 bytes of Pro source or Pro teaser leak under missing, invalid, expired,
 * or free-tier tokens.
 */
async function loadAuthorizedDetail({ client, target, needContent, origin, withUtm }) {
  const { kind, slug, isFree } = target;

  // Non-free Pro work or Pro Video Skill: fail closed immediately if no API key configured
  if (!isFree && !client.hasApiKey) {
    const code = kind === "skill" ? "MEMBERSHIP_REQUIRED" : "AUTH_REQUIRED";
    const msg =
      kind === "skill"
        ? `"${slug}" is a Pro Video Skill. Authenticate with a valid Pro API Token (\`npx motion3d-mcp activate <m3d_token>\` or \`Authorization: Bearer m3d_...\`) to inspect or extract its source files.`
        : `"${slug}" is a Pro 3D work. Authenticate with a valid Pro/unlocked API Token (\`npx motion3d-mcp activate <m3d_token>\` or \`Authorization: Bearer m3d_...\`) to inspect or extract its source files.`;
    return { error: buildProGateError({ slug, type: kind, code, message: msg, origin, withUtm }) };
  }

  let detail;
  try {
    detail = kind === "skill" ? await client.getSkillDetail(slug) : await client.getWorkDetail(slug);
  } catch (err) {
    if (err?.code === "INVALID_API_KEY" || err?.status === 401 || err?.status === 403) {
      return {
        error: buildProGateError({
          slug,
          type: kind,
          code: err.code || "INVALID_API_KEY",
          message: err.message || "Authentication failed. Rotate or re-activate your Motion3D API Token.",
          origin,
          withUtm,
          campaign: "auth_retry",
        }),
      };
    }
    throw err;
  }

  const confirmedFree =
    kind === "skill"
      ? detail.access_level === "free" || detail.tier === "free"
      : detail.tier === "free";

  if (confirmedFree) {
    return { detail, isFree: true, unlocked: true };
  }

  // Strictly check upstream entitlement flags for Pro assets
  const unlocked = Boolean(
    detail.prompt_unlocked === true ||
      detail.skill_unlocked === true ||
      detail.entitlement?.already_unlocked === true
  );
  const canUnlock = Boolean(detail.entitlement?.can_unlock === true);

  if (!unlocked && !canUnlock) {
    const code =
      detail.entitlement?.reason ||
      (kind === "skill" ? "MEMBERSHIP_REQUIRED" : "UPGRADE_OR_BUY");
    const msg =
      detail.entitlement?.message_en ||
      (kind === "skill"
        ? `Your account does not have an active Pro membership required to access Pro Video Skill "${slug}".`
        : `Your account does not have Pro membership or single-buy unlock for "${slug}".`);
    return { error: buildProGateError({ slug, type: kind, code, message: msg, origin, withUtm }) };
  }

  // If caller needs source content of an entitled-but-not-yet-unlocked Pro asset, unlock via upstream gate
  if (needContent && !unlocked && canUnlock) {
    if (typeof client.unlockAsset !== "function") {
      return {
        error: buildProGateError({
          slug,
          type: kind,
          code: "AUTH_REQUIRED",
          message: `Unlock "${slug}" first before reading source files.`,
          origin,
          withUtm,
        }),
      };
    }
    try {
      const unlockRes = await client.unlockAsset(kind, slug);
      if (!unlockRes || !unlockRes.ok) {
        return {
          error: buildProGateError({
            slug,
            type: kind,
            code: unlockRes?.reason || "AUTH_REQUIRED",
            message: unlockRes?.error_en || unlockRes?.error || `Not entitled to unlock "${slug}".`,
            origin,
            withUtm,
          }),
        };
      }
      return {
        detail: {
          ...detail,
          prompt_unlocked: kind === "work",
          skill_unlocked: kind === "skill",
          code_files: Array.isArray(unlockRes.code_files) ? unlockRes.code_files : detail.code_files,
          download_url: unlockRes.download_url || null,
        },
        isFree: false,
        unlocked: true,
      };
    } catch (err) {
      return {
        error: buildProGateError({
          slug,
          type: kind,
          code: err?.code || "MEMBERSHIP_REQUIRED",
          message: err?.message || `Authorization required to read "${slug}".`,
          origin,
          withUtm,
        }),
      };
    }
  }

  return { detail, isFree: false, unlocked, canUnlock };
}

/**
 * Tool handler: `list_asset_files`
 */
export async function listAssetFiles({
  client,
  slug,
  type = "auto",
  origin = "https://motion3d.dev",
  withUtm = (u) => u,
}) {
  const baseOrigin = String(origin || client?.baseUrl || "https://motion3d.dev").replace(/\/+$/, "");
  const target = await resolveInspectTarget(client, slug, type, { origin: baseOrigin, withUtm });
  if (target.error) return target.error;

  // Case 1: Free MIT Shadcn / WebGPU-TSL Block
  if (target.kind === "block") {
    const item = target.blockItem;
    const isTsl = isTslRegistryBlock(item);
    const files = (Array.isArray(item.files) ? item.files : [])
      .filter((f) => f && f.path && isReadableTextPath(f.path))
      .map((f) => {
        const content = typeof f.content === "string" ? f.content : "";
        return {
          path: f.path,
          target: f.target || null,
          module_tag: classifyModuleTag(f.path, content),
          language: detectLanguage(f.path),
          bytes: content ? UTF8_ENCODER.encode(content).byteLength : null,
          lines: content ? content.split(/\r?\n/).length : null,
          readable: true,
        };
      });

    const previewInfo = getOpenPreviewInfo(target.slug, baseOrigin, withUtm, "list_files");
    const payload = {
      ok: true,
      slug: target.slug,
      type: "block",
      title: item.title || target.slug,
      license: item.meta?.license || "MIT",
      is_free: true,
      authorized: true,
      renderer: isTsl ? "webgpu-tsl" : item.meta?.renderer || "webgl2",
      file_count: files.length,
      files,
      editable_slots: buildEditableSlotSummary("block", target.slug, item.meta || {}, files),
      cli_install: `npx shadcn@latest add @motion3d/${target.slug}`,
      ...(previewInfo.has_open_live_preview
        ? {
            has_open_live_preview: true,
            live_preview_url: previewInfo.live_preview_url,
            clean_preview_url: previewInfo.clean_preview_url,
          }
        : {}),
      next_step: `Call read_asset_file({ slug: "${target.slug}", type: "block", path: "${files[0]?.path || ""}" }) to read specific lines, or compose_motion3d_plan({ slugs: ["${target.slug}"], framework: "nextjs-app-router" }).`,
    };
    return { isError: false, payload };
  }

  // Case 2: Free MIT Craft / Design Agent Skill (8 skills)
  if (target.kind === "agent-skill") {
    const item = target.catalogItem;
    let files = [];
    if (item.download_path && typeof client.downloadUint8Array === "function") {
      try {
        const zipBytes = await client.downloadUint8Array(item.download_path);
        const entries = await parseZipEntriesAsync(zipBytes, { stripTopFolder: true });
        files = entries
          .filter((e) => isReadableTextPath(e.path))
          .map((e) => ({
            path: e.path,
            module_tag: classifyModuleTag(e.path),
            language: detectLanguage(e.path),
            bytes: e.bytes,
            lines: null,
            readable: true,
          }));
      } catch {}
    }
    if (files.length === 0) {
      files = (Array.isArray(item.files) ? item.files : [])
        .filter((p) => isReadableTextPath(p))
        .map((p) => ({
          path: p,
          module_tag: classifyModuleTag(p),
          language: detectLanguage(p),
          bytes: null,
          lines: null,
          readable: true,
        }));
    }

    const payload = {
      ok: true,
      slug: target.slug,
      type: "skill",
      skill_domain: "craft-mit",
      title: item.name_en || target.slug,
      license: "MIT",
      is_free: true,
      authorized: true,
      file_count: files.length,
      files,
      editable_slots: buildEditableSlotSummary("agent-skill", target.slug, item, files),
      page_url: withUtm(`${baseOrigin}/assets/agent-skills/`, "list_files"),
      next_step: `Call read_asset_file({ slug: "${target.slug}", type: "skill", path: "${files.find((f) => f.path === "SKILL.md")?.path || files[0]?.path || "SKILL.md"}" }).`,
    };
    return { isError: false, payload };
  }

  // Case 3: Work or Video Skill (strict entitlement verification)
  const auth = await loadAuthorizedDetail({ client, target, needContent: false, origin: baseOrigin, withUtm });
  if (auth.error) return auth.error;

  const { detail, isFree } = auth;
  const codeFiles = Array.isArray(detail.code_files) ? detail.code_files : [];
  const files = codeFiles
    .filter((f) => f && f.path && isReadableTextPath(f.path))
    .map((f) => {
      const content = typeof f.content === "string" ? f.content : "";
      const bytes = content
        ? UTF8_ENCODER.encode(content).byteLength
        : typeof f.size_kb === "number"
          ? Math.round(f.size_kb * 1024)
          : null;
      return {
        path: f.path,
        module_tag: classifyModuleTag(f.path, content),
        language: f.lang || detectLanguage(f.path),
        bytes,
        lines: typeof f.lines === "number" ? f.lines : content ? content.split(/\r?\n/).length : null,
        readable: true,
      };
    });

  // Video Skills also ship local render scripts inside their ZIP archive
  if (target.kind === "skill") {
    const existing = new Set(files.map((f) => f.path));
    for (const extraScript of ["scripts/render_video.mjs", "scripts/render_video.py"]) {
      if (!existing.has(extraScript)) {
        files.push({
          path: extraScript,
          module_tag: "render-script",
          language: detectLanguage(extraScript),
          bytes: null,
          lines: null,
          readable: true,
          source_location: "package-zip",
        });
      }
    }
  }

  const previewInfo = target.kind === "work" ? getOpenPreviewInfo(target.slug, baseOrigin, withUtm, "list_files") : null;
  const payload = {
    ok: true,
    slug: target.slug,
    type: target.kind,
    title_en: detail.title_en || detail.name_en || target.slug,
    title_zh: detail.title_zh || detail.name_zh || null,
    license: isFree ? "MIT" : "Commercial Pro",
    is_free: isFree,
    authorized: true,
    entitlement_status: isFree ? "free_mit" : auth.unlocked ? "pro_unlocked" : "pro_entitled_ready",
    renderer: detail.renderer || (target.kind === "skill" ? "deterministic-html-mp4" : "webgl2"),
    total_zip_files: detail.zip_info?.file_count ?? files.length,
    file_count: files.length,
    files,
    editable_slots: buildEditableSlotSummary(target.kind, target.slug, detail, files),
    page_url: withUtm(`${baseOrigin}/${target.kind === "skill" ? "skills" : "works"}/${target.slug}/`, "list_files"),
    ...(previewInfo?.has_open_live_preview
      ? {
          has_open_live_preview: true,
          live_preview_url: previewInfo.live_preview_url,
          clean_preview_url: previewInfo.clean_preview_url,
        }
      : {}),
    next_step: `Call read_asset_file({ slug: "${target.slug}", type: "${target.kind}", path: "${files[0]?.path || ""}", start_line: 1, end_line: 120 }) to inspect only the module you need.`,
  };

  return { isError: false, payload };
}

function sliceFileContent(fullText, startLineRaw, endLineRaw) {
  const normalizedText = String(fullText || "");
  const allLines = normalizedText.split(/\r?\n/);
  const totalLines = allLines.length;

  const startLine = Math.max(1, Math.min(totalLines, Number.isFinite(Number(startLineRaw)) ? Math.floor(Number(startLineRaw)) : 1));
  const requestedEnd =
    endLineRaw !== undefined && endLineRaw !== null && Number.isFinite(Number(endLineRaw))
      ? Math.floor(Number(endLineRaw))
      : startLine + MAX_LINES_PER_READ - 1;
  const maxEnd = Math.min(totalLines, startLine + MAX_LINES_PER_READ - 1);
  let actualEnd = Math.max(startLine, Math.min(requestedEnd, maxEnd));

  const picked = [];
  let byteCount = 0;
  let byteCapped = false;

  for (let ln = startLine; ln <= actualEnd; ln++) {
    const lineStr = allLines[ln - 1];
    const lineBytes = UTF8_ENCODER.encode((picked.length > 0 ? "\n" : "") + lineStr).byteLength;
    if (picked.length > 0 && byteCount + lineBytes > MAX_BYTES_PER_READ) {
      actualEnd = ln - 1;
      byteCapped = true;
      break;
    }
    if (picked.length === 0 && lineBytes > MAX_BYTES_PER_READ) {
      picked.push(lineStr.slice(0, MAX_BYTES_PER_READ));
      byteCount = UTF8_ENCODER.encode(picked[0]).byteLength;
      actualEnd = ln;
      byteCapped = true;
      break;
    }
    picked.push(lineStr);
    byteCount += lineBytes;
  }

  const content = picked.join("\n");
  const truncated = actualEnd < totalLines || byteCapped;

  return {
    content,
    total_lines: totalLines,
    start_line: startLine,
    end_line: actualEnd,
    returned_lines: picked.length,
    bytes: byteCount,
    truncated,
    ...(truncated && actualEnd < totalLines ? { next_start_line: actualEnd + 1 } : {}),
  };
}

/**
 * Tool handler: `read_asset_file`
 */
export async function readAssetFile({
  client,
  slug,
  type = "auto",
  path: requestedPath,
  start_line,
  end_line,
  origin = "https://motion3d.dev",
  withUtm = (u) => u,
}) {
  // 1. Validate path BEFORE making any upstream network call
  const pathCheck = validateAssetRelativePath(requestedPath);
  if (!pathCheck.ok) {
    return {
      isError: true,
      text: JSON.stringify(
        {
          ok: false,
          error_code: pathCheck.code,
          path: String(requestedPath || ""),
          message: pathCheck.error,
        },
        null,
        2
      ),
    };
  }
  const safePath = pathCheck.path;

  const baseOrigin = String(origin || client?.baseUrl || "https://motion3d.dev").replace(/\/+$/, "");
  const target = await resolveInspectTarget(client, slug, type, { origin: baseOrigin, withUtm });
  if (target.error) return target.error;

  // Case 1: Free MIT Shadcn / TSL Block
  if (target.kind === "block") {
    const item = target.blockItem;
    const files = Array.isArray(item.files) ? item.files : [];
    const matched = files.find((f) => f && f.path === safePath) || files.find((f) => f && f.target === safePath);
    if (!matched || typeof matched.content !== "string") {
      return {
        isError: true,
        text: JSON.stringify(
          {
            ok: false,
            error_code: "FILE_NOT_FOUND",
            slug: target.slug,
            type: "block",
            path: safePath,
            available_files: files.filter((f) => f?.path && isReadableTextPath(f.path)).map((f) => f.path),
            message: `File "${safePath}" does not exist in block "${target.slug}".`,
          },
          null,
          2
        ),
      };
    }

    const slice = sliceFileContent(matched.content, start_line, end_line);
    const moduleTag = classifyModuleTag(matched.path, matched.content);
    const payload = {
      ok: true,
      slug: target.slug,
      type: "block",
      path: matched.path,
      module_tag: moduleTag,
      language: detectLanguage(matched.path),
      license: item.meta?.license || "MIT",
      is_free: true,
      authorized: true,
      ...slice,
      editable_hints: extractFileEditableHints(matched.content, moduleTag),
    };
    return { isError: false, payload };
  }

  // Case 2: Free MIT Craft / Design Agent Skill
  if (target.kind === "agent-skill") {
    const item = target.catalogItem;
    if (!item.download_path || typeof client.downloadUint8Array !== "function") {
      return {
        isError: true,
        text: JSON.stringify(
          {
            ok: false,
            error_code: "UNAVAILABLE",
            message: `Unable to stream MIT craft skill "${target.slug}" in this environment.`,
          },
          null,
          2
        ),
      };
    }
    const zipBytes = await client.downloadUint8Array(item.download_path);
    const entries = await parseZipEntriesAsync(zipBytes, { stripTopFolder: true });
    const matched = entries.find((e) => e.path === safePath);
    if (!matched) {
      return {
        isError: true,
        text: JSON.stringify(
          {
            ok: false,
            error_code: "FILE_NOT_FOUND",
            slug: target.slug,
            type: "skill",
            path: safePath,
            available_files: entries.filter((e) => isReadableTextPath(e.path)).map((e) => e.path),
            message: `File "${safePath}" not found inside MIT craft skill "${target.slug}".`,
          },
          null,
          2
        ),
      };
    }
    const text = await matched.readText();
    const slice = sliceFileContent(text, start_line, end_line);
    const moduleTag = classifyModuleTag(safePath, text);
    const payload = {
      ok: true,
      slug: target.slug,
      type: "skill",
      skill_domain: "craft-mit",
      path: safePath,
      module_tag: moduleTag,
      language: detectLanguage(safePath),
      license: "MIT",
      is_free: true,
      authorized: true,
      ...slice,
      editable_hints: extractFileEditableHints(text, moduleTag),
    };
    return { isError: false, payload };
  }

  // Case 3: Work or Video Skill (STRICT entitlement verification — 0-byte Pro leak)
  const auth = await loadAuthorizedDetail({ client, target, needContent: true, origin: baseOrigin, withUtm });
  if (auth.error) return auth.error;

  const { detail, isFree, unlocked } = auth;
  if (!isFree && !unlocked) {
    return buildProGateError({
      slug: target.slug,
      type: target.kind,
      code: target.kind === "skill" ? "MEMBERSHIP_REQUIRED" : "AUTH_REQUIRED",
      message: `Authorization required before reading source code of "${target.slug}".`,
      origin: baseOrigin,
      withUtm,
    });
  }

  // Match against verified code_files ONLY (never fall back to teasers or /preview/)
  // IMPORTANT: upstream /api/skills & /api/works pre-truncate large files (~42KB) in inline code_files.
  // When inline truncation marker is detected (or file only lives in the ZIP like render_video.mjs),
  // stream the COMPLETE untruncated file from the authorized signed ZIP (reusing detail.download_url if already unlocked!).
  const codeFiles = Array.isArray(detail.code_files) ? detail.code_files : [];
  const matchedCodeFile = codeFiles.find((f) => f && f.path === safePath);

  let fullText = null;
  if (
    matchedCodeFile &&
    typeof matchedCodeFile.content === "string" &&
    !isInlineViewerTruncated(matchedCodeFile.content)
  ) {
    fullText = matchedCodeFile.content;
  } else if (typeof client.downloadUint8Array === "function") {
    try {
      let zipUrl = detail.download_url || null;
      if (!zipUrl && typeof client.prepareInstall === "function") {
        const manifest = await client.prepareInstall(target.kind, target.slug);
        zipUrl = manifest?.download_url || null;
      }
      if (zipUrl) {
        const zipBytes = await client.downloadUint8Array(zipUrl);
        const entries = await parseZipEntriesAsync(zipBytes, { stripTopFolder: true });
        const zipMatch = entries.find((e) => e.path === safePath);
        if (zipMatch) {
          fullText = await zipMatch.readText();
        }
      }
    } catch (err) {
      if (err?.status === 401 || err?.status === 403) {
        return buildProGateError({
          slug: target.slug,
          type: target.kind,
          code: err.code || "AUTH_REQUIRED",
          message: err.message || `Not authorized to read "${safePath}" from "${target.slug}".`,
          origin: baseOrigin,
          withUtm,
        });
      }
    }
  }

  if (typeof fullText !== "string") {
    return {
      isError: true,
      text: JSON.stringify(
        {
          ok: false,
          error_code: "FILE_NOT_FOUND",
          slug: target.slug,
          type: target.kind,
          path: safePath,
          available_files: codeFiles.filter((f) => f?.path && isReadableTextPath(f.path)).map((f) => f.path),
          message: `File "${safePath}" was not found in "${target.slug}". Call list_asset_files first to inspect available paths.`,
        },
        null,
        2
      ),
    };
  }

  const slice = sliceFileContent(fullText, start_line, end_line);
  const moduleTag = classifyModuleTag(safePath, fullText);
  const payload = {
    ok: true,
    slug: target.slug,
    type: target.kind,
    path: safePath,
    module_tag: moduleTag,
    language: matchedCodeFile?.lang || detectLanguage(safePath),
    license: isFree ? "MIT" : "Commercial Pro",
    is_free: isFree,
    authorized: true,
    ...slice,
    editable_hints: extractFileEditableHints(fullText, moduleTag),
  };
  return { isError: false, payload };
}
