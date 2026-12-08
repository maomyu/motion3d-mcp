export function normalizeQuery(str) {
  return String(str || "").trim().toLowerCase();
}

const SEARCH_STOP_WORDS = new Set([
  // English filler / intent verbs
  "a", "an", "the", "for", "with", "and", "or", "in", "on", "to", "of", "by", "at",
  "is", "are", "be", "as", "from", "into", "that", "this", "my", "our", "your",
  "want", "need", "build", "make", "create", "find", "show", "me", "please", "site", "website",
  // Common host frameworks (compatible with all standalone/React blocks, should not tank search recall)
  "nextjs", "next.js", "next", "react", "reactjs", "vue", "vuejs", "nuxt", "svelte", "astro",
  "tailwind", "tailwindcss", "html", "html5", "css", "css3", "js", "ts", "typescript", "javascript",
  // Chinese filler / intent words
  "的", "一个", "一款", "风", "风格", "感", "特效", "效果", "帮我", "做", "做一个", "找", "找一个",
  "想要", "需要", "给我", "可以", "用来", "用于", "模板", "源码", "页面", "网页", "网站", "视频",
]);

const CJK_TERMS = [
  "开发者工具", "产品发布", "产品演示", "数据看板", "交互组件", "滚动叙事", "视觉视频",
  "爆炸图", "微交互", "着色器", "短视频", "宣传片", "发布片", "作品集", "仪表盘", "小红书",
  "视频号", "奢侈品", "玻璃拟态", "粒子特效", "音频响应", "滚屏叙事", "品牌片头", "代码对比",
  "暗黑", "深色", "黑夜", "浅色", "白色", "极简", "赛博", "科技", "首屏", "英雄",
  "官网", "整站", "电商", "商城", "商店", "购物", "滚屏", "视差", "流体", "抖动",
  "半调", "背景", "极光", "粒子", "点云", "体素", "玻璃", "水晶", "折射", "金属",
  "液态", "按钮", "开关", "卡片", "导航", "数据", "看板", "金融", "页脚", "音频",
  "声波", "硬件", "手表", "机械", "拆解", "汽车", "建筑", "香水", "时尚", "服装",
  "抖音", "快手", "竖屏", "横屏", "发布", "广告", "演示", "终端", "代码", "科普",
  "解说", "动画", "片头", "转场", "镜头", "动效", "组件", "质感", "免费", "开源",
  "开发", "工具", "产品", "品牌", "交互", "星空", "星系", "海洋", "水波", "丝绸",
  "神经布料", "高斯泼溅", "传送门", "软体", "布料", "气泡", "织物",
];
// Longest terms first for greedy CJK segmentation
const CJK_TERMS_SORTED = [...new Set(CJK_TERMS)].sort((a, b) => b.length - a.length);

const SEARCH_SYNONYMS = {
  // English synonyms
  streetwear: ["rainwear", "fashion", "apparel", "drop", "lookbook"],
  fashion: ["apparel", "rainwear", "lookbook", "runway", "luxury-fashion"],
  storefront: ["store", "shop", "ecommerce", "commerce", "flagship", "drop", "ecommerce-store"],
  ecommerce: ["storefront", "store", "shop", "commerce", "flagship", "ecommerce-store", "ecommerce-dtc"],
  shop: ["storefront", "store", "ecommerce", "cart", "ecommerce-store"],
  saas: ["software", "dashboard", "app", "workspace", "analytics", "saas-fintech", "ui-demo"],
  video: ["film", "reel", "promo", "launch", "sting", "explainer", "video-skills"],
  vertical: ["9:16", "reels", "shorts", "tiktok", "social-short"],
  tiktok: ["9:16", "vertical", "social-short", "reels", "shorts", "sting", "reel"],
  reels: ["9:16", "vertical", "social-short", "tiktok", "shorts", "sting", "reel"],
  shorts: ["9:16", "vertical", "social-short", "tiktok", "reels", "sting", "reel"],
  promo: ["launch-film", "social-short", "ui-demo", "launch", "sting", "reel", "commercial"],
  trailer: ["launch-film", "cinematic", "launch", "film", "commercial"],
  launch: ["launch-film", "promo", "release", "devtool", "commercial"],
  producthunt: ["launch-film", "ui-demo", "launch", "promo", "commercial"],
  shader: ["glsl", "webgl", "webgl2", "webgpu", "tsl", "webgpu-tsl", "fluid", "dither", "webgl-shader", "scenes-shaders"],
  webgpu: ["webgpu-tsl", "tsl", "wgsl", "three-tsl", "shader", "scenes-shaders"],
  tsl: ["webgpu-tsl", "webgpu", "wgsl", "shader", "scenes-shaders"],
  cloth: ["soft-body-cloth", "nedo", "xpbd", "fabric", "silk", "soft-body", "webgpu-tsl"],
  softbody: ["soft-body-cloth", "cloth", "xpbd", "nedo", "physics"],
  splat: ["gaussian-splatting", "3dgs", "portal", "point-cloud", "splatting"],
  "3dgs": ["gaussian-splatting", "splat", "portal", "point-cloud"],
  gaussian: ["gaussian-splatting", "3dgs", "splat", "portal"],
  devtool: ["cli", "terminal", "code", "diff", "developer", "ui-demo"],
  developer: ["cli", "terminal", "code", "diff", "devtool"],
  hardware: ["exploded", "xray", "x-ray", "acoustic", "mechanical", "keycap", "turbine", "automotive-hardware"],
  exploded: ["cutaway", "teardown", "disassembly", "xray", "x-ray", "turbine", "chronometer"],
  hero: ["hero-section", "above-the-fold", "banner", "landing", "sections"],
  footer: ["interactive-footer", "bottom", "outro"],
  dashboard: ["data-hud", "hud", "cockpit", "telemetry", "analytics", "treasury"],
  fintech: ["saas-fintech", "treasury", "ledger", "data-hud", "vault", "finance"],
  bento: ["navigation-layout", "gallery", "grid", "shelf", "treasury"],
  background: ["ambient-background", "loop", "aurora", "caustics", "webgl-shader", "shader"],
  component: ["components", "3d-ui", "micro-interaction", "widget", "card"],
  card: ["3d-ui", "collector", "foil", "holographic", "bento", "cards"],
  portfolio: ["portfolio-studio", "studio-portfolio", "studio", "monograph", "exhibition"],
  glassmorphism: ["glass", "caustics", "crystal", "refractive", "translucent", "pelagic"],
  glass: ["caustics", "crystal", "refractive", "translucent", "pelagic", "x-ray"],
  particle: ["point-cloud", "particles", "voxel", "galaxy", "orbital", "bronze-vault"],
  aurora: ["nocturne", "veil", "mesh", "ambient-background", "ribbon", "silk"],
  minimalist: ["light", "swiss", "editorial", "clean", "alabaster", "chalk", "studio"],
  white: ["light", "alabaster", "chalk", "vellum", "porcelain", "minimal"],
  dark: ["obsidian", "nocturne", "abyssal", "midnight", "carbon"],
  logo: ["brand-ident", "ident", "reveal", "emblem", "wordmark", "crest"],
  intro: ["brand-ident", "opener", "ident", "reveal"],
  explainer: ["editorial-craft", "science", "diagram", "blueprint", "annotated"],
  perfume: ["botanical", "extrait", "fragrance", "atelier", "luxury-fashion", "breva", "koya", "tilia"],
  luxury: ["luxury-fashion", "boutique", "atelier", "horology", "extrait", "bespoke"],
  audio: ["audio-reactive", "acoustic", "waveform", "vinyl", "sound", "spectrogram"],
  scroll: ["scroll-choreography", "scroll-film", "scroll-section", "scroll-story"],
  storytelling: ["scroll-film", "scroll-choreography", "narrative", "scroll-section"],

  // Chinese synonyms -> bilingual & Taxonomy v2 terms
  暗黑: ["dark", "obsidian", "abyssal", "nocturne", "暗夜", "深色"],
  深色: ["dark", "obsidian", "abyssal", "nocturne", "暗夜"],
  黑夜: ["dark", "nocturne", "obsidian", "midnight", "暗夜"],
  浅色: ["light", "alabaster", "chalk", "vellum", "porcelain", "浅色"],
  白色: ["light", "alabaster", "chalk", "vellum", "white"],
  极简: ["light", "swiss", "editorial", "minimal", "chalk", "极简"],
  赛博: ["dark", "neon", "phosphor", "ascii", "matrix", "amber", "cyber"],
  科技: ["ai-tech", "ai", "tech", "photonic", "compute", "futuristic", "科技"],
  首屏: ["hero-section", "hero", "sections", "landing", "首屏"],
  英雄: ["hero-section", "hero", "sections", "首屏"],
  官网: ["full-website", "websites", "flagship", "hero-section", "官网", "整站"],
  整站: ["full-website", "websites", "flagship", "整站"],
  电商: ["ecommerce-store", "ecommerce-dtc", "configurator-cart", "shop", "store", "电商"],
  商城: ["ecommerce-store", "ecommerce-dtc", "configurator-cart", "store", "电商"],
  商店: ["ecommerce-store", "ecommerce-dtc", "store", "boutique", "电商"],
  作品集: ["portfolio-studio", "studio-portfolio", "gallery", "exhibition", "作品集"],
  滚屏: ["scroll-choreography", "scroll-film", "scroll-section", "滚屏"],
  视差: ["scroll-choreography", "scroll-section", "depth", "parallax"],
  着色器: ["webgl-shader", "scenes-shaders", "shader", "glsl", "webgl2", "着色器"],
  流体: ["fluid", "dither", "caustics", "liquid", "swell", "流体"],
  抖动: ["dither", "bayer", "risograph", "halftone", "抖动"],
  半调: ["halftone", "dither", "lithographic", "dots", "半调"],
  背景: ["ambient-background", "webgl-shader", "scenes-shaders", "loop", "background", "背景"],
  极光: ["aurora", "nocturne", "veil", "mesh", "ambient-background", "极光"],
  粒子: ["particle", "point-cloud", "voxel", "galaxy", "orbital", "粒子", "点云"],
  粒子特效: ["particle", "point-cloud", "voxel", "galaxy", "orbital", "粒子"],
  点云: ["point-cloud", "particle", "bronze-vault", "点云"],
  体素: ["voxel", "cairn-voxel", "terrain", "体素"],
  玻璃: ["glass", "caustics", "crystal", "translucent", "refract", "pelagic", "玻璃", "水晶"],
  玻璃拟态: ["glass", "caustics", "crystal", "translucent", "frosted", "玻璃"],
  水晶: ["crystal", "stratum", "voronoi", "tessera", "glass", "晶格", "水晶"],
  质感: ["tactile", "glass", "ceramic", "metallic", "foil", "matte", "质感"],
  金属: ["metallic", "chrome", "mercury", "bronze", "brass", "foil", "金属"],
  液态: ["liquid", "mercury", "obsidian", "fluid", "caustics", "液态"],
  微交互: ["micro-interaction", "components", "cursor-physics", "toggle", "pill", "微交互"],
  交互组件: ["components", "3d-ui", "micro-interaction", "data-hud", "交互组件"],
  组件: ["components", "3d-ui", "micro-interaction", "data-hud", "组件"],
  按钮: ["micro-interaction", "pill", "toggle", "keycap", "seal", "cta", "按钮"],
  开关: ["micro-interaction", "dimmer", "louvre", "toggle", "seal", "开关"],
  卡片: ["3d-ui", "card", "foil", "prism", "bento", "cards", "卡片"],
  导航: ["navigation-layout", "bento", "vinyl", "shelf", "nav", "导航"],
  数据: ["data-hud", "telemetry", "analytics", "dashboard", "chart", "metric", "数据"],
  数据看板: ["data-hud", "dashboard", "telemetry", "treasury", "cockpit", "看板", "仪表"],
  看板: ["data-hud", "dashboard", "telemetry", "treasury", "cockpit", "看板"],
  仪表盘: ["data-hud", "dashboard", "telemetry", "cockpit", "gauge", "仪表"],
  金融: ["saas-fintech", "treasury", "ledger", "vault", "fintech", "金融"],
  页脚: ["interactive-footer", "footer", "carillon", "页脚"],
  音频: ["audio-reactive", "acoustic", "waveform", "vinyl", "spectrogram", "音频", "声波"],
  声波: ["waveform", "acoustic", "audio-reactive", "spectrogram", "声波"],
  硬件: ["automotive-hardware", "exploded", "xray", "x-ray", "turbine", "chronometer", "keycap", "hardware", "硬件"],
  手表: ["chronometer", "horology", "korvik", "exploded", "watch", "手表", "机械"],
  机械: ["mechanical", "chronometer", "keycap", "detent", "turbine", "机械"],
  拆解: ["exploded", "teardown", "cutaway", "disassembly", "xray", "x-ray", "korvik", "kadenz", "turbine", "拆解", "爆炸"],
  爆炸图: ["exploded", "cutaway", "teardown", "disassembly", "turbine", "korvik", "kadenz", "爆炸", "拆解"],
  汽车: ["automotive-hardware", "automotive", "vehicle", "hardware", "汽车"],
  建筑: ["architecture-travel", "architectural", "pavilion", "louvre", "sanctuary", "建筑"],
  香水: ["perfume", "botanical", "extrait", "fragrance", "breva", "koya", "tilia", "香水"],
  奢侈品: ["luxury-fashion", "boutique", "atelier", "horology", "extrait", "奢侈"],
  时尚: ["luxury-fashion", "runway", "lookbook", "apparel", "fashion", "时尚"],
  抖音: ["9:16", "vertical", "social-short", "reels", "shorts", "tiktok", "sting", "竖屏"],
  小红书: ["9:16", "vertical", "social-short", "commercial", "promo", "reels", "竖屏"],
  快手: ["9:16", "vertical", "social-short", "reels", "shorts", "竖屏"],
  视频号: ["9:16", "vertical", "social-short", "commercial", "promo", "竖屏"],
  竖屏: ["9:16", "vertical", "social-short", "reels", "shorts", "竖屏"],
  横屏: ["16:9", "widescreen", "launch-film", "ui-demo", "横屏"],
  短视频: ["9:16", "vertical", "social-short", "sting", "reel", "短视频"],
  发布片: ["launch-film", "commercial", "ui-demo", "launch", "devtool", "发布"],
  产品发布: ["launch-film", "commercial", "ui-demo", "launch", "promo", "发布"],
  宣传片: ["launch-film", "commercial", "social-short", "promo", "ui-demo", "宣传"],
  发布: ["launch-film", "launch", "promo", "ui-demo", "commercial", "发布"],
  广告: ["commercial", "promo", "launch-film", "social-short", "brand-ident"],
  产品演示: ["ui-demo", "commercial", "demo", "walkthrough", "app", "saas"],
  演示: ["ui-demo", "demo", "walkthrough", "interactive", "演示"],
  开发者工具: ["devtool", "cli", "terminal", "code-diff", "code", "ui-demo", "开发者"],
  开发者: ["devtool", "cli", "terminal", "code-diff", "code", "developer", "开发者"],
  终端: ["terminal", "cli", "console", "code-diff", "command", "终端"],
  代码: ["code", "diff", "code-diff", "terminal", "devtool", "代码"],
  科普: ["explainer", "editorial-craft", "science", "satellite", "anatomy", "diagram", "科普", "解说"],
  解说: ["explainer", "editorial-craft", "diagram", "annotated", "breakdown", "解说"],
  动画: ["motion-craft", "explainer", "kinetic", "reel", "sting", "动画", "动效"],
  动效: ["motion-craft", "kinetic", "micro-interaction", "sting", "ident", "动效"],
  片头: ["brand-ident", "ident", "logo", "reveal", "opener", "片头"],
  品牌片头: ["brand-ident", "ident", "logo", "reveal", "片头"],
  转场: ["shot-pack", "transition", "seam", "pack", "转场"],
  镜头: ["shot-pack", "editorial-craft", "cinematic", "camera", "镜头"],
  产品: ["product-stage", "commercial", "launch-film", "ui-demo", "product", "产品"],
  品牌: ["brand-ident", "full-website", "flagship", "commercial", "品牌"],
  交互: ["components", "micro-interaction", "3d-ui", "cursor-physics", "interactive", "交互"],
  免费: ["free", "free-mit", "mit", "免费"],
  开源: ["free-mit", "mit", "devtool", "cli", "code-diff", "开源"],
  布料: ["soft-body-cloth", "cloth", "nedo", "xpbd", "fabric", "silk", "布料"],
  神经布料: ["soft-body-cloth", "webgpu-tsl", "nedo", "cloth", "xpbd"],
  软体: ["soft-body-cloth", "cloth", "xpbd", "physics", "软体"],
  织物: ["soft-body-cloth", "cloth", "fabric", "silk", "织物"],
  高斯泼溅: ["gaussian-splatting", "3dgs", "splat", "portal", "高斯"],
  传送门: ["gaussian-splatting", "3dgs", "portal", "传送门"],
  气泡: ["gaussian-splatting", "3dgs", "portal", "bubble", "glass", "气泡"],
};

const HAS_CJK_RE = /[\u4e00-\u9fff]/;

function segmentCjkRun(run) {
  const out = [];
  let i = 0;
  while (i < run.length) {
    let matched = "";
    for (const term of CJK_TERMS_SORTED) {
      if (run.startsWith(term, i)) {
        matched = term;
        break;
      }
    }
    if (matched) {
      out.push(matched);
      i += matched.length;
    } else if (i + 2 <= run.length) {
      // Unrecognized CJK segment: emit 2-char bigram and advance by 1 if next char starts a known term
      const nextKnown = CJK_TERMS_SORTED.some((term) => run.startsWith(term, i + 1));
      if (nextKnown) {
        out.push(run.slice(i, i + 1));
        i += 1;
      } else {
        out.push(run.slice(i, i + 2));
        i += 2;
      }
    } else {
      out.push(run.slice(i, i + 1));
      i += 1;
    }
  }
  return out;
}

export function tokenizeQuery(query) {
  const q = normalizeQuery(query);
  if (!q) return [];

  const chunks = q
    .split(/[\s,;/|()[\]{}，。、：；！？【】（）「」『』·]+/)
    .map((t) => t.replace(/^[-_.'"]+|[-_.'"]+$/g, ""))
    .filter(Boolean);

  const raw = [];
  for (const chunk of chunks) {
    if (!HAS_CJK_RE.test(chunk)) {
      raw.push(chunk);
      continue;
    }
    // Split mixed CJK + ASCII/digit runs cleanly (e.g. "暗黑风3D首屏" -> ["暗黑风", "3d", "首屏"])
    const subRuns = chunk.match(/[\u4e00-\u9fff]+|[^\u4e00-\u9fff]+/g) || [chunk];
    for (const sub of subRuns) {
      if (HAS_CJK_RE.test(sub)) {
        raw.push(...segmentCjkRun(sub));
      } else {
        const cleaned = sub.replace(/^[-_.'"]+|[-_.'"]+$/g, "");
        if (cleaned) raw.push(cleaned);
      }
    }
  }

  const deduped = [...new Set(raw)];
  if (deduped.length <= 1) return deduped;
  const meaningful = deduped.filter((t) => !SEARCH_STOP_WORDS.has(t));
  return meaningful.length > 0 ? meaningful : deduped;
}

export function scoreSearch(primaryParts, secondaryParts, query) {
  const q = normalizeQuery(query);
  if (!q) return { matched: true, strict: true, score: 1 };
  const tokens = tokenizeQuery(q);
  if (tokens.length === 0) return { matched: true, strict: true, score: 1 };

  const primary = primaryParts.filter(Boolean).join(" ").toLowerCase();
  const fullHay = `${primary} ${secondaryParts.filter(Boolean).join(" ").toLowerCase()}`;

  let directHits = 0;
  let synonymHits = 0;
  let primaryHits = 0;
  let synonymHitStrength = 0;

  for (const tok of tokens) {
    const stem = !HAS_CJK_RE.test(tok) && tok.length >= 4 && tok.endsWith("s") ? tok.slice(0, -1) : tok;
    const hitPrimary = primary.includes(tok) || (stem !== tok && primary.includes(stem));
    const hitFull = hitPrimary || fullHay.includes(tok) || (stem !== tok && fullHay.includes(stem));
    if (hitFull) {
      directHits += 1;
      if (hitPrimary) primaryHits += 1;
    } else {
      const syns = SEARCH_SYNONYMS[tok] || SEARCH_SYNONYMS[stem] || [];
      let matchedSyns = 0;
      for (const syn of syns) {
        if (fullHay.includes(syn)) matchedSyns += 1;
      }
      if (matchedSyns > 0) {
        synonymHits += 1;
        synonymHitStrength += Math.min(3, matchedSyns);
      }
    }
  }

  const totalHits = directHits + synonymHits;
  const strict = directHits === tokens.length;
  const allCovered = totalHits === tokens.length;
  const phraseBonus = fullHay.includes(q) ? 20 : 0;
  const score =
    (strict ? 100 : allCovered ? 60 : 0) +
    phraseBonus +
    directHits * 10 +
    primaryHits * 4 +
    synonymHits * 7 +
    synonymHitStrength * 2;

  return {
    matched: totalHits > 0,
    strict,
    allCovered,
    directHits,
    totalHits,
    tokenCount: tokens.length,
    score,
  };
}

export function rankSearchCandidates(candidates, query, getPrimary, getSecondary) {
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
  const fullCoverage = scored.filter((e) => e.allCovered);
  if (fullCoverage.length > 0) {
    fullCoverage.sort((a, b) => b.score - a.score || b.directHits - a.directHits || a.idx - b.idx);
    const mode = strictMatches.length === fullCoverage.length ? "exact_all_tokens" : strictMatches.length > 0 ? "exact_plus_semantic" : "semantic_all_tokens";
    return { items: fullCoverage.map((e) => e.item), mode };
  }

  const multiMatches = scored.filter((e) => (e.tokenCount >= 3 ? e.totalHits >= 2 : e.totalHits >= 1));
  const pool = multiMatches.length > 0 ? multiMatches : scored;
  pool.sort((a, b) => b.score - a.score || b.directHits - a.directHits || a.idx - b.idx);
  return { items: pool.map((e) => e.item), mode: "ranked_overlap" };
}
