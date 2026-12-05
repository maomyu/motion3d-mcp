export function normalizeQuery(str) {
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
  hero: ["hero-section", "above-the-fold", "banner", "landing"],
  footer: ["interactive-footer", "bottom", "outro"],
  dashboard: ["data-hud", "hud", "cockpit", "telemetry", "analytics", "treasury"],
  bento: ["navigation-layout", "gallery", "grid", "shelf"],
  background: ["ambient-background", "loop", "aurora", "caustics"],
  component: ["components", "3d-ui", "micro-interaction", "widget", "card"],
  portfolio: ["portfolio-studio", "studio-portfolio", "studio", "monograph", "exhibition"],
};

export function tokenizeQuery(query) {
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
  if (strictMatches.length > 0) {
    strictMatches.sort((a, b) => b.score - a.score || a.idx - b.idx);
    return { items: strictMatches.map((e) => e.item), mode: "exact_all_tokens" };
  }

  const multiMatches = scored.filter((e) => e.tokenCount >= 3 ? e.totalHits >= 2 : e.totalHits >= 1);
  const pool = multiMatches.length > 0 ? multiMatches : scored;
  pool.sort((a, b) => b.score - a.score || b.directHits - a.directHits || a.idx - b.idx);
  return { items: pool.map((e) => e.item), mode: "ranked_overlap" };
}
