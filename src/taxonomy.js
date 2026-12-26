import { normalizePalette, publicAsset, PUBLIC_CARD_HINT } from "./conversion-ux.js";
import { normalizeQuery } from "./search.js";
import { getOpenPreviewInfo } from "./open-previews.js";

/**
 * Motion3D Taxonomy v2.1 SSOT mirror + legacy v1 alias normalization.
 * Aligned with https://motion3d.dev Taxonomy v2.1 (5+1 pillars, 15 web categories,
 * 8 business industries, 9 interaction/rendering capabilities, 2 renderers,
 * 2 video skill groups, 3 difficulties, 11 browser 3D tools, 8 MIT craft skills).
 */

export const PILLAR_META = {
  websites: {
    key: "websites",
    en: "3D Websites",
    zh: "3D 整站",
    route: "/templates/",
  },
  sections: {
    key: "sections",
    en: "Sections",
    zh: "首屏与区块",
    route: "/sections/",
  },
  components: {
    key: "components",
    en: "Components",
    zh: "交互组件",
    route: "/components/",
  },
  "scenes-shaders": {
    key: "scenes-shaders",
    en: "Scenes & Shaders",
    zh: "场景与着色器",
    route: "/scenes-shaders/",
  },
  "video-skills": {
    key: "video-skills",
    en: "Video Skills",
    zh: "视频 Skills",
    route: "/skills/",
  },
  "assets-tools": {
    key: "assets-tools",
    en: "Assets & Tools",
    zh: "素材与工具",
    route: "/tools/",
  },
};

export const WEB_PILLARS = ["websites", "sections", "components", "scenes-shaders"];
export const WEB_PILLAR_SET = new Set(WEB_PILLARS);

export const WEB_CATEGORIES = [
  "full-website",
  "ecommerce-store",
  "portfolio-studio",
  "scroll-film",
  "hero-section",
  "scroll-section",
  "product-stage",
  "interactive-footer",
  "3d-ui",
  "micro-interaction",
  "navigation-layout",
  "data-hud",
  "3d-scene",
  "webgl-shader",
  "ambient-background",
];
export const WEB_CATEGORY_SET = new Set(WEB_CATEGORIES);

export const WEB_CATEGORY_TO_PILLAR = {
  "full-website": "websites",
  "ecommerce-store": "websites",
  "portfolio-studio": "websites",
  "scroll-film": "websites",
  "hero-section": "sections",
  "scroll-section": "sections",
  "product-stage": "sections",
  "interactive-footer": "sections",
  "3d-ui": "components",
  "micro-interaction": "components",
  "navigation-layout": "components",
  "data-hud": "components",
  "3d-scene": "scenes-shaders",
  "webgl-shader": "scenes-shaders",
  "ambient-background": "scenes-shaders",
};

export const INDUSTRIES = [
  "ai-tech",
  "saas-fintech",
  "ecommerce-dtc",
  "luxury-fashion",
  "studio-portfolio",
  "architecture-travel",
  "automotive-hardware",
  "culture-food-media",
];
export const INDUSTRY_SET = new Set(INDUSTRIES);

export const CAPABILITIES = [
  "3d-object",
  "scroll-choreography",
  "cursor-physics",
  "configurator-cart",
  "live-controller",
  "audio-reactive",
  "webgpu-tsl",
  "soft-body-cloth",
  "gaussian-splatting",
];
export const CAPABILITY_SET = new Set(CAPABILITIES);

export const RENDERERS = ["webgpu-tsl", "webgl2"];
export const RENDERER_SET = new Set(RENDERERS);

export const THEMES = ["dark", "light", "editorial-color"];
export const THEME_SET = new Set(THEMES);

export const WORK_DELIVERIES = ["free-mit", "pro", "single-buy", "mcp", "shadcn"];
export const SKILL_DELIVERIES = ["free-mit", "pro", "mcp", "npx-skills"];

export const DIFFICULTIES = ["beginner", "intermediate", "advanced"];
export const DIFFICULTY_SET = new Set(DIFFICULTIES);

export const SKILL_GROUPS = ["commercial", "editorial-craft"];
export const SKILL_GROUP_SET = new Set(SKILL_GROUPS);

export const ASSETS_TOOLS_SUBCATEGORIES = ["browser-tools", "agent-skills-other"];
export const ASSETS_TOOLS_SUBCATEGORY_SET = new Set(ASSETS_TOOLS_SUBCATEGORIES);

export const BROWSER_TOOLS = [
  "neural-cloth-hero-lab",
  "3dgs-portal-hero-builder",
  "glb-viewer-and-compressor",
  "3d-product-configurator-builder",
  "shopify-3d-embed-generator",
  "3d-ecommerce-tco-calculator",
  "webgl-hero-generator",
  "3d-showcase-mockup",
  "vfx-flipbook-generator",
  "4k-cinema-recorder",
  "3d-camera-previs",
];

export const DESIGN_AGENT_SKILLS = [
  "extract-design-md",
  "threejs-60fps-craft",
  "web-taste-100-audit",
  "image-to-3d-hero",
  "threejs-dual-cinema",
  "webgpu-tsl-blocks",
  "ai-glb-to-webgpu",
  "neural-cloth-physics",
];

export const SKILL_GROUP_META = {
  commercial: {
    key: "commercial",
    en: "Commercial & Launch",
    zh: "商业营销组",
    categories: ["launch-film", "ui-demo", "brand-ident", "social-short"],
  },
  "editorial-craft": {
    key: "editorial-craft",
    en: "Editorial & Motion Craft",
    zh: "内容与镜头组",
    categories: ["explainer", "motion-craft", "shot-pack"],
  },
};

export const SKILL_CATEGORY_TO_GROUP = {
  "launch-film": "commercial",
  "ui-demo": "commercial",
  "brand-ident": "commercial",
  "social-short": "commercial",
  explainer: "editorial-craft",
  "motion-craft": "editorial-craft",
  "shot-pack": "editorial-craft",
};

export const LEGACY_ALIASES = {
  categories: {
    "hero-landing": "hero-section",
    "interactive-ui": "3d-ui",
    "webgl-shader": "webgl-shader",
    "full-website": "full-website",
  },
  category_to_pillar: {
    "full-website": "websites",
    "hero-landing": "sections",
    "interactive-ui": "components",
    "webgl-shader": "scenes-shaders",
  },
  industries: {
    "tech-ai": "ai-tech",
    "fintech-saas": "saas-fintech",
    ecommerce: "ecommerce-dtc",
    architecture: "architecture-travel",
    editorial: "studio-portfolio",
    "creative-ui": null,
  },
  industry_redirects: {
    "creative-ui": {
      pillar: "components",
      route: "/components/",
    },
  },
  capabilities: {
    "3d-scene": "3d-object",
    "scroll-driven": "scroll-choreography",
    "scroll-story": "scroll-choreography",
    "cursor-fx": "cursor-physics",
    "cursor-physics": "cursor-physics",
    "ecommerce-cart": "configurator-cart",
    "shop-cart": "configurator-cart",
    "micro-ui": "cursor-physics",
    "glsl-shader": "live-controller",
    "editorial-typo": "scroll-choreography",
    webgpu: "webgpu-tsl",
    tsl: "webgpu-tsl",
    "three-tsl": "webgpu-tsl",
    "webgpu-tsl": "webgpu-tsl",
    cloth: "soft-body-cloth",
    "soft-body": "soft-body-cloth",
    xpbd: "soft-body-cloth",
    nedo: "soft-body-cloth",
    "neural-cloth": "soft-body-cloth",
    "soft-body-cloth": "soft-body-cloth",
    "3dgs": "gaussian-splatting",
    splat: "gaussian-splatting",
    "gaussian-splat": "gaussian-splatting",
    "gaussian-splatting": "gaussian-splatting",
  },
  renderers: {
    webgpu: "webgpu-tsl",
    tsl: "webgpu-tsl",
    "webgpu+tsl": "webgpu-tsl",
    "webgpu/tsl": "webgpu-tsl",
    "three-tsl": "webgpu-tsl",
    "webgpu-tsl": "webgpu-tsl",
    webgl: "webgl2",
    glsl: "webgl2",
    "webgl2-glsl": "webgl2",
    webgl2: "webgl2",
  },
  themes: {
    dark: "dark",
    light: "light",
    color: "editorial-color",
    "editorial-color": "editorial-color",
  },
  difficulties: {
    starter: "beginner",
    beginner: "beginner",
    standard: "intermediate",
    intermediate: "intermediate",
    pro: "advanced",
    advanced: "advanced",
  },
};

export function normalizeDifficulty(raw) {
  const v = normalizeQuery(raw);
  if (!v || v === "all") return "";
  return LEGACY_ALIASES.difficulties[v] || v;
}

export function normalizeTheme(raw) {
  const v = normalizeQuery(raw);
  if (!v || v === "all") return "";
  return LEGACY_ALIASES.themes[v] || v;
}

export function normalizeCapability(raw) {
  const v = normalizeQuery(raw);
  if (!v || v === "all") return "";
  return LEGACY_ALIASES.capabilities[v] || v;
}

export function normalizeRenderer(raw) {
  const v = normalizeQuery(raw);
  if (!v || v === "all") return "";
  return LEGACY_ALIASES.renderers[v] || v;
}

export function getPillarMeta(pillarKey) {
  return PILLAR_META[pillarKey] || PILLAR_META.websites;
}

/**
 * Derives canonical Taxonomy v2 fields for a work item, supporting both v2 API
 * payloads and graceful fallback on v1 payloads (before v2 production deploy).
 */
export function deriveWorkV2Fields(it = {}) {
  const rawCategory = normalizeQuery(it.category);
  let category = rawCategory;
  if (!WEB_CATEGORY_SET.has(category) && LEGACY_ALIASES.categories[category]) {
    category = LEGACY_ALIASES.categories[category];
  }

  let pillar = normalizeQuery(it.pillar);
  if (!pillar) {
    if (WEB_CATEGORY_TO_PILLAR[rawCategory]) {
      pillar = WEB_CATEGORY_TO_PILLAR[rawCategory];
    } else if (LEGACY_ALIASES.category_to_pillar[rawCategory]) {
      pillar = LEGACY_ALIASES.category_to_pillar[rawCategory];
    } else if (normalizeQuery(it.industry_key) === "creative-ui") {
      pillar = "components";
    } else {
      pillar = "websites";
    }
  }
  const pillarMeta = getPillarMeta(pillar);

  const rawIndustry = normalizeQuery(it.industry || it.industry_key);
  let industry = rawIndustry;
  if (rawIndustry && !INDUSTRY_SET.has(rawIndustry)) {
    if (Object.prototype.hasOwnProperty.call(LEGACY_ALIASES.industries, rawIndustry)) {
      industry = LEGACY_ALIASES.industries[rawIndustry] || "";
    }
  }

  let capabilities;
  if (Array.isArray(it.capabilities) && it.capabilities.length > 0) {
    capabilities = [...new Set(it.capabilities.map((c) => normalizeCapability(c)).filter(Boolean))];
  } else {
    capabilities = [
      ...new Set(
        (it.interactions || [])
          .map((x) => normalizeCapability(x))
          .filter((x) => CAPABILITY_SET.has(x))
      ),
    ];
  }

  const theme = normalizeTheme(it.theme) || "dark";

  let delivery;
  if (Array.isArray(it.delivery) && it.delivery.length > 0) {
    delivery = [...new Set(it.delivery.map((d) => normalizeQuery(d)).filter(Boolean))];
  } else {
    delivery = it.tier === "free" ? ["free-mit", "mcp"] : ["single-buy", "pro", "mcp"];
  }

  const difficulty = it.difficulty ? normalizeDifficulty(it.difficulty) : null;
  const has_controller =
    typeof it.has_controller === "boolean"
      ? it.has_controller
      : capabilities.includes("live-controller");

  const rawRenderer = normalizeQuery(it.renderer);
  const techText = (it.tech_stack || []).map((t) => normalizeQuery(t)).join(" ");
  const hasWebGpuSignal =
    rawRenderer === "webgpu-tsl" ||
    rawRenderer.includes("webgpu") ||
    rawRenderer.includes("tsl") ||
    capabilities.includes("webgpu-tsl") ||
    /\bwebgpu\b|\btsl\b|\bwgsl\b/.test(techText);
  const hasWebGl2Signal =
    rawRenderer === "webgl2" ||
    rawRenderer === "webgl" ||
    rawRenderer.includes("webgl") ||
    rawRenderer.includes("glsl") ||
    /\bwebgl2?\b|\bglsl\b|three\.?js/.test(techText) ||
    category === "webgl-shader" ||
    category === "3d-scene" ||
    capabilities.includes("3d-object") ||
    (it.interactions || []).some((x) => normalizeQuery(x) === "glsl-shader");
  const renderer = hasWebGpuSignal ? "webgpu-tsl" : hasWebGl2Signal ? "webgl2" : null;

  return {
    pillar,
    pillar_en: it.pillar_en || pillarMeta.en,
    pillar_zh: it.pillar_zh || pillarMeta.zh,
    pillar_route: pillarMeta.route,
    category: category || rawCategory,
    legacy_category: it.legacy_category || (LEGACY_ALIASES.categories[rawCategory] ? rawCategory : null),
    industry: industry || null,
    capabilities,
    renderer,
    theme,
    delivery,
    difficulty,
    has_controller,
  };
}

/**
 * Derives canonical Taxonomy v2 fields for a Visual Video Agent Skill,
 * supporting both v2 API payloads and graceful fallback on v1 payloads.
 */
export function deriveSkillV2Fields(sk = {}) {
  const isFree = sk.access_level === "free" || sk.tier === "free";
  const pillar = normalizeQuery(sk.pillar) || "video-skills";
  const pillarMeta = getPillarMeta(pillar);
  const skill_domain = normalizeQuery(sk.skill_domain) || "video";

  const rawCat = normalizeQuery(sk.category);
  const skill_group = normalizeQuery(sk.skill_group) || SKILL_CATEGORY_TO_GROUP[rawCat] || "commercial";
  const groupMeta = SKILL_GROUP_META[skill_group] || SKILL_GROUP_META.commercial;

  const difficulty = sk.difficulty ? normalizeDifficulty(sk.difficulty) : null;

  let delivery;
  if (Array.isArray(sk.delivery) && sk.delivery.length > 0) {
    delivery = [...new Set(sk.delivery.map((d) => normalizeQuery(d)).filter(Boolean))];
  } else {
    delivery = isFree ? ["free-mit", "mcp", "npx-skills"] : ["pro", "mcp", "npx-skills"];
  }

  return {
    pillar,
    pillar_en: sk.pillar_en || pillarMeta.en,
    pillar_zh: sk.pillar_zh || pillarMeta.zh,
    pillar_route: pillarMeta.route,
    skill_domain,
    skill_group,
    skill_group_en: sk.skill_group_en || groupMeta.en,
    skill_group_zh: sk.skill_group_zh || groupMeta.zh,
    difficulty,
    delivery,
  };
}

/**
 * Resolves search_motion3d_works filters with transparent legacy v1 alias mapping,
 * matching Motion3D's canonical /api/catalog query semantics.
 */
export function resolveWorkFilters({
  pillar: rawPillar,
  category: rawCategory,
  industry: rawIndustry,
  capability: rawCapability,
  interaction: rawInteraction,
  renderer: rawRenderer,
  theme: rawTheme,
  delivery: rawDelivery,
  difficulty: rawDifficulty,
  tier: rawTier,
} = {}) {
  const clean = (v) => {
    const s = normalizeQuery(v);
    return s && s !== "all" ? s : "";
  };

  let pillar = clean(rawPillar);
  const catIn = clean(rawCategory);
  const indIn = clean(rawIndustry);
  const capIn = clean(rawCapability);
  const ixIn = clean(rawInteraction);
  const rendererIn = clean(rawRenderer);
  const themeIn = clean(rawTheme);
  const delivery = clean(rawDelivery);
  const diffIn = clean(rawDifficulty);
  const tier = clean(rawTier);

  const aliasMappings = {};

  let category = "";
  let legacyCategoryFallback = "";
  if (catIn) {
    if (WEB_CATEGORY_SET.has(catIn)) {
      category = catIn;
    } else if (LEGACY_ALIASES.category_to_pillar[catIn]) {
      if (!pillar) {
        pillar = LEGACY_ALIASES.category_to_pillar[catIn];
        aliasMappings.category = {
          from: catIn,
          to_pillar: pillar,
          legacy_subcategory: LEGACY_ALIASES.categories[catIn] || null,
        };
      } else {
        category = LEGACY_ALIASES.categories[catIn] || catIn;
        legacyCategoryFallback = catIn;
        aliasMappings.category = { from: catIn, to: category };
      }
    } else if (LEGACY_ALIASES.categories[catIn]) {
      category = LEGACY_ALIASES.categories[catIn];
      legacyCategoryFallback = catIn;
      aliasMappings.category = { from: catIn, to: category };
    } else {
      category = catIn;
    }
  }

  let industry = "";
  let legacyIndustryRedirected = "";
  if (indIn) {
    if (LEGACY_ALIASES.industry_redirects[indIn]) {
      const redir = LEGACY_ALIASES.industry_redirects[indIn];
      legacyIndustryRedirected = indIn;
      if (!pillar && redir.pillar) {
        pillar = redir.pillar;
      }
      aliasMappings.industry = {
        from: indIn,
        to_pillar: redir.pillar,
        note: "creative-ui moved from industry to pillar='components' in Taxonomy v2",
      };
    } else if (Object.prototype.hasOwnProperty.call(LEGACY_ALIASES.industries, indIn)) {
      industry = LEGACY_ALIASES.industries[indIn] || "";
      if (industry && industry !== indIn) {
        aliasMappings.industry = { from: indIn, to: industry };
      }
    } else {
      industry = indIn;
    }
  }

  const capabilities = [];
  const rawCapabilities = [];
  for (const [paramName, rawVal] of [
    ["capability", capIn],
    ["interaction", ixIn],
  ]) {
    if (!rawVal) continue;
    const mapped = normalizeCapability(rawVal);
    capabilities.push(mapped);
    rawCapabilities.push(rawVal);
    if (mapped !== rawVal) {
      aliasMappings[paramName] = { from: rawVal, to: mapped };
    }
  }

  const renderer = rendererIn ? normalizeRenderer(rendererIn) : "";
  if (rendererIn && renderer !== rendererIn) {
    aliasMappings.renderer = { from: rendererIn, to: renderer };
  }

  const theme = themeIn ? normalizeTheme(themeIn) : "";
  if (themeIn && theme !== themeIn) {
    aliasMappings.theme = { from: themeIn, to: theme };
  }

  const difficulty = diffIn ? normalizeDifficulty(diffIn) : "";
  if (diffIn && difficulty !== diffIn) {
    aliasMappings.difficulty = { from: diffIn, to: difficulty };
  }

  const appliedFilters = {
    ...(pillar ? { pillar } : {}),
    ...(category ? { category } : {}),
    ...(industry ? { industry } : {}),
    ...(capabilities.length === 1
      ? { capability: capabilities[0] }
      : capabilities.length > 1
        ? { capabilities: [...new Set(capabilities)] }
        : {}),
    ...(renderer ? { renderer } : {}),
    ...(theme ? { theme } : {}),
    ...(delivery ? { delivery } : {}),
    ...(difficulty ? { difficulty } : {}),
    ...(tier ? { tier } : {}),
  };

  return {
    pillar,
    category,
    legacyCategoryFallback,
    industry,
    legacyIndustryRedirected,
    capabilities: [...new Set(capabilities)],
    rawCapabilities: [...new Set(rawCapabilities)],
    renderer,
    theme,
    delivery,
    difficulty,
    tier,
    appliedFilters,
    aliasMappings,
  };
}

/**
 * Filters a list of works against resolved Taxonomy v2 filters (works with both
 * v2 and v1 catalog payloads).
 */
export function filterWorks(allItems, rawParams = {}) {
  const resolved = resolveWorkFilters(rawParams);
  const filtered = (allItems || []).filter((it) => {
    const d = deriveWorkV2Fields(it);

    if (resolved.tier && it.tier !== resolved.tier) return false;

    if (resolved.pillar) {
      const v1CreativeUiMatch =
        !it.pillar &&
        resolved.legacyIndustryRedirected === "creative-ui" &&
        normalizeQuery(it.industry_key) === "creative-ui";
      if (d.pillar !== resolved.pillar && !v1CreativeUiMatch) return false;
    }

    if (resolved.category) {
      const catQ = resolved.category;
      const isCanonical = WEB_CATEGORY_SET.has(catQ);
      const exactMatch =
        d.category === catQ ||
        normalizeQuery(it.category) === catQ ||
        (resolved.legacyCategoryFallback && normalizeQuery(it.legacy_category) === resolved.legacyCategoryFallback);
      const labelMatch =
        !isCanonical &&
        (normalizeQuery(it.category_en).includes(catQ) || normalizeQuery(it.category_zh).includes(catQ));
      if (!exactMatch && !labelMatch) return false;
    }

    if (resolved.industry) {
      const indQ = resolved.industry;
      const isCanonical = INDUSTRY_SET.has(indQ);
      if (isCanonical) {
        if (d.industry !== indQ) return false;
      } else {
        const indMatch =
          d.industry === indQ ||
          normalizeQuery(it.industry_key) === indQ ||
          normalizeQuery(it.industry_en).includes(indQ) ||
          normalizeQuery(it.industry_zh).includes(indQ) ||
          normalizeQuery(it.industry_group_en).includes(indQ) ||
          normalizeQuery(it.industry_group_zh).includes(indQ);
        if (!indMatch) return false;
      }
    }

    if (resolved.capabilities.length > 0) {
      const itemCaps = d.capabilities;
      const itemIxs = (it.interactions || []).map((x) => normalizeQuery(x));
      for (let i = 0; i < resolved.capabilities.length; i++) {
        const cap = resolved.capabilities[i];
        const rawCap = resolved.rawCapabilities[i] || cap;
        const matched =
          itemCaps.includes(cap) ||
          itemIxs.some((x) => x === rawCap || x === cap || (!CAPABILITY_SET.has(cap) && x.includes(rawCap)));
        if (!matched) return false;
      }
    }

    if (resolved.renderer && d.renderer !== resolved.renderer) return false;
    if (resolved.theme && d.theme !== resolved.theme) return false;
    if (resolved.delivery && !d.delivery.includes(resolved.delivery)) return false;
    if (resolved.difficulty && d.difficulty !== resolved.difficulty) return false;

    return true;
  });

  return {
    items: filtered,
    appliedFilters: resolved.appliedFilters,
    aliasMappings: resolved.aliasMappings,
  };
}

/**
 * Resolves search_motion3d_skills filters with Taxonomy v2 skill_group &
 * normalized 3-tier difficulty (auto-mapping pro/standard/starter).
 */
export function resolveSkillFilters({
  category: rawCategory,
  skill_group: rawSkillGroup,
  access: rawAccess,
  aspect_ratio: rawAspect,
  difficulty: rawDifficulty,
  delivery: rawDelivery,
} = {}) {
  const clean = (v) => {
    const s = normalizeQuery(v);
    return s && s !== "all" ? s : "";
  };

  const category = clean(rawCategory);
  const skill_group = clean(rawSkillGroup);
  const access = clean(rawAccess);
  const aspect_ratio = clean(rawAspect);
  const diffIn = clean(rawDifficulty);
  const delivery = clean(rawDelivery);

  const aliasMappings = {};
  const difficulty = diffIn ? normalizeDifficulty(diffIn) : "";
  if (diffIn && difficulty !== diffIn) {
    aliasMappings.difficulty = { from: diffIn, to: difficulty };
  }

  const appliedFilters = {
    ...(skill_group ? { skill_group } : {}),
    ...(category ? { category } : {}),
    ...(access ? { access } : {}),
    ...(aspect_ratio ? { aspect_ratio } : {}),
    ...(difficulty ? { difficulty } : {}),
    ...(delivery ? { delivery } : {}),
  };

  return {
    category,
    skill_group,
    access,
    aspect_ratio,
    difficulty,
    delivery,
    appliedFilters,
    aliasMappings,
  };
}

/**
 * Filters a list of Visual Video Agent Skills against Taxonomy v2 filters
 * (works with both v2 and v1 skill catalog payloads).
 */
export function filterSkills(allSkills, rawParams = {}) {
  const resolved = resolveSkillFilters(rawParams);
  const filtered = (allSkills || []).filter((sk) => {
    const d = deriveSkillV2Fields(sk);
    const isFree = sk.access_level === "free" || sk.tier === "free";

    if (resolved.access === "free" && !isFree) return false;
    if (resolved.access === "pro" && isFree) return false;

    if (resolved.skill_group && d.skill_group !== resolved.skill_group) return false;

    if (resolved.category) {
      const catQ = resolved.category;
      const catMatch =
        normalizeQuery(sk.category) === catQ ||
        normalizeQuery(sk.category_en).includes(catQ) ||
        normalizeQuery(sk.category_zh).includes(catQ);
      if (!catMatch) return false;
    }

    if (resolved.aspect_ratio && normalizeQuery(sk.aspect_ratio) !== resolved.aspect_ratio) {
      return false;
    }

    if (resolved.difficulty && d.difficulty !== resolved.difficulty) return false;
    if (resolved.delivery && !d.delivery.includes(resolved.delivery)) return false;

    return true;
  });

  return {
    skills: filtered,
    appliedFilters: resolved.appliedFilters,
    aliasMappings: resolved.aliasMappings,
  };
}

/**
 * Computes live pillar counts across web works.
 */
export function computeWorkPillarCounts(allItems) {
  const counts = {
    websites: 0,
    sections: 0,
    components: 0,
    "scenes-shaders": 0,
  };
  for (const it of allItems || []) {
    const { pillar } = deriveWorkV2Fields(it);
    if (Object.prototype.hasOwnProperty.call(counts, pillar)) {
      counts[pillar] += 1;
    }
  }
  return counts;
}

/**
 * Formats an explicit allowlisted work detail response (v2 fields + canonical URLs).
 * NEVER surfaces any private video URL fields.
 */
export function formatWorkDetail(d, origin, withUtm, installTool = "install_motion3d_asset") {
  const derived = deriveWorkV2Fields(d);
  const isFree = d.tier === "free";
  const preview = getOpenPreviewInfo(d.slug, origin, withUtm, "work_detail", {
    tier: d.tier,
    previewAvailable: d.preview_available,
  });
  return {
    type: "work",
    slug: d.slug,
    title_en: d.title_en,
    title_zh: d.title_zh,
    tier: d.tier,
    is_free: isFree,
    pricing: isFree ? { usd: 0, cny: 0 } : {usd:7.2,cny:49.9},
    pillar: derived.pillar,
    pillar_en: derived.pillar_en,
    pillar_zh: derived.pillar_zh,
    pillar_url: withUtm(`${origin}${derived.pillar_route}`, "work_detail"),
    category: derived.category,
    category_en: d.category_en,
    category_zh: d.category_zh,
    industry: derived.industry,
    industry_en: d.industry_group_en || d.industry_en,
    industry_zh: d.industry_group_zh || d.industry_zh,
    theme: derived.theme,
    renderer: derived.renderer,
    capabilities: derived.capabilities,
    interactions: d.interactions || [],
    delivery: derived.delivery,
    difficulty: derived.difficulty,
    has_controller: derived.has_controller,
    tech_stack: d.tech_stack || [],
    palette: normalizePalette(d.palette),
    one_liner_en: d.one_liner_en,
    one_liner_zh: d.one_liner_zh,
    layout_and_sections_en: d.layout_and_sections_en,
    motion_and_tech_en: d.motion_and_tech_en,
    files: (isFree || (d.entitlement?.policy_version === 3 && d.entitlement?.may_read_now === true && ["single_buy","membership"].includes(d.entitlement.entitlement_basis)) ? d.code_files || [] : []).map((f) => ({ path: f.path, lines: f.lines, size_kb: f.size_kb })),
    specs: {
      file_count: d.zip_info?.file_count,
      zip_size_kb: d.zip_info?.zip_size_kb,
      critic_score: d.critic_score,
    },
    entitlement: d.entitlement || null,
    page_url: withUtm(`${origin}/works/${d.slug}/`, "work_detail"),
    has_open_live_preview: preview.has_open_live_preview,
    preview_access: preview.preview_access,
    live_preview_url: preview.live_preview_url,
    clean_preview_url: preview.clean_preview_url,
    upgrade_url: withUtm(`${origin}/plans/`, "work_detail"),
    install_hint: isFree
      ? `Inspect specific files with list_asset_files / read_asset_file, generate a framework integration plan with compose_motion3d_plan, or install the full package with ${installTool}({ slug: "${d.slug}", type: "work" }).`
      : PUBLIC_CARD_HINT,
  };
}

/**
 * Formats an explicit allowlisted skill detail response (v2 fields + canonical URLs).
 * NEVER surfaces any private video URL fields.
 */
export function formatSkillDetail(d, origin, withUtm, installTool = "install_motion3d_asset") {
  const derived = deriveSkillV2Fields(d);
  const isFree = d.access_level === "free" || d.tier === "free";
  return {
    type: "skill",
    slug: d.slug,
    name_en: d.name_en,
    name_zh: d.name_zh,
    access_level: isFree ? "free" : "pro_membership_only",
    is_free: isFree,
    pillar: derived.pillar,
    pillar_en: derived.pillar_en,
    pillar_zh: derived.pillar_zh,
    pillar_url: withUtm(`${origin}${derived.pillar_route}`, "skill_detail"),
    skill_domain: derived.skill_domain,
    skill_group: derived.skill_group,
    skill_group_en: derived.skill_group_en,
    skill_group_zh: derived.skill_group_zh,
    category: d.category,
    category_en: d.category_en,
    category_zh: d.category_zh,
    difficulty: derived.difficulty,
    delivery: derived.delivery,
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
    files: (isFree || (d.entitlement?.policy_version === 3 && d.entitlement?.may_read_now === true && ["single_buy","membership"].includes(d.entitlement.entitlement_basis)) ? d.code_files || [] : []).map((f) => ({ path: f.path, lines: f.lines, size_kb: f.size_kb })),
    entitlement: d.entitlement || null,
    page_url: withUtm(`${origin}/skills/${d.slug}/`, "skill_detail"),
    upgrade_url: withUtm(`${origin}/plans/`, "skill_detail"),
    install_hint: isFree
      ? `Inspect SKILL.md / shot-grammar.md / design-tokens.json directly via list_asset_files + read_asset_file, or install the full Video Skill with ${installTool}({ slug: "${d.slug}", type: "skill" }).`
      : "Call list_asset_files or read_asset_file without a token to see the public outline and membership options.",
  };
}

/** Attach only the reviewed public outline and actions to a commercial detail card. */
export async function assetPresentation(client, type, detail, origin, withUtm, installTool) {
  const result = type === "skill" ? formatSkillDetail(detail,origin,withUtm,installTool) :
    formatWorkDetail(detail,origin,withUtm,installTool);
  if (!result.is_free) {
    const asset = await client.getPublicAsset(type, detail.slug);
    result.asset = publicAsset(asset,type,detail.slug,{lang:client.lang, journeyId:client.journeyId || client.newJourney?.()});
  }
  return result;
}
