/**
 * Motion3D v114 / MCP v2.5.0 Open Watermark-Free Live Previews Policy & SSOT.
 *
 * Policy (`all-public-3d-works`):
 *  - Every public 3D work in Motion3D's live catalog (119 works: 12 permanently Free MIT
 *    + 107 Pro works, plus future public 3D works) exposes a watermark-free fullscreen
 *    interactive preview at `/preview/<slug>/` and `/preview/<slug>/?clean=1`.
 *  - Commercial source archives (`/_pkg/pro/*`), `list_asset_files`, `read_asset_file`,
 *    and `install_motion3d_asset` for non-free Pro works remain strictly auth-gated
 *    (zero-byte source leak without valid entitlement).
 *
 * Runtime-agnostic (shared by Local Stdio MCP and Cloudflare Worker).
 */

const VALID_PREVIEW_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,120}$/i;

export const OPEN_PREVIEW_POLICY = "all-public-3d-works";

export const FREE_MIT_WORK_SLUGS = [
  "neural-silk-hero",
  "nocturne-veil",
  "cairn-seal",
  "halftone-swell",
  "maren-desk",
  "noctis-loom",
  "solaia-louvre",
  "tactile-3d-dock",
  "stride-carbon-runner",
  "pelagic-glass",
  "stratum-echo",
  "dither-tide",
];

export const OPEN_PRO_PREVIEW_SLUGS = [
  "chrono-m-rangefinder",
  "vesper-bistro-lane",
  "terravault-isle",
  "headland-breakers",
  "salone-light-studio",
  "solis-dune-atelier",
  "tidal-shore-studio",
  "koen-pavilion",
  "kami-vale",
  "prism-type-stage",
  "crimson-ink-odyssey",
  "spatial-layer-explode",
  "chronos-atelier-film",
  "atelier-drape-couture",
  "kyoto-pavilion-splat",
  "monolith-cinema-launch",
  "plush-foil-packaging",
  "spatial-bubble-portal",
  "obsidian-mirror-gallery",
  "solaris-bust-hero",
  "aero-titanium-card",
  "amber-raster",
  "arc-folio",
  "atelier-plinth-diorama",
  "birch-treasury",
  "circadian-smart-ring",
  "cobalt-avian-halftone",
  "cyclorama-hall",
  "datum-marlow",
  "helios-lattice",
  "lumen-palm-particles",
  "lumina-orrery-lab",
  "pluvia-station",
  "prisma-eyewear-lens",
  "scroll-deck-3d",
  "vellum-void",
  "aura-desk-companion",
  "kronos-macropad-3d",
  "atlas-relay",
  "breva",
  "caldera-foundry",
  "caldern",
  "detent-deck",
  "firn-dome",
  "gauge-lidar",
  "heliomesh",
  "helion-atlas",
  "kaen-tea",
  "kilnweave",
  "stipple-atelier",
  "torus",
  "trampane",
  "veralis-editions",
  "brim",
  "chroma-nocturne",
  "halcyone",
  "kadenz-m1",
  "korvik-c09",
  "koya-extrait",
  "linden-basin",
  "meridian-grid",
  "nordvale",
  "overpass-queue",
  "quiet-tide",
  "solera",
  "solstice-prism",
  "strixo",
  "takt-deck",
  "vorn-helmet",
  "wavefront-spectra",
  "boreal-core",
  "bronze-vault",
  "farorbit",
  "kurokawa-gyre",
  "manta-lattice",
  "mochi-table",
  "orven-crest",
  "wuxia-cloud-realm",
  "particle-loom",
  "sonalith",
  "valsera",
  "vespera-chrome",
  "albaia",
  "halden-optik",
  "isoline-forge",
  "metric-loom",
  "maris-ops",
  "solva-vault",
  "vernant-calibre",
  "aethelis-spiral",
  "helia-conduits",
  "kestrel-pulse",
  "solaya-coco",
  "tilia-atelier",
  "calyx-elixir",
  "carillon-toile",
  "koda-vinyl",
  "oruka-washi",
  "tilo",
  "oriole-grid",
  "solvane",
  "tessera-noctis",
  "vela-edge",
  "verdigris-drift",
  "cairn-voxel",
  "tephra",
  "varden",
  "sorrel",
];

export const OPEN_LIVE_PREVIEW_LIST = [...FREE_MIT_WORK_SLUGS, ...OPEN_PRO_PREVIEW_SLUGS];
export const FREE_MIT_WORK_SET = new Set(FREE_MIT_WORK_SLUGS);
export const OPEN_PRO_PREVIEW_SET = new Set(OPEN_PRO_PREVIEW_SLUGS);
export const OPEN_LIVE_PREVIEW_SET = new Set(OPEN_LIVE_PREVIEW_LIST);

export const OPEN_PREVIEW_COUNTS = {
  policy: OPEN_PREVIEW_POLICY,
  total: OPEN_LIVE_PREVIEW_LIST.length, // 119
  free_mit: FREE_MIT_WORK_SLUGS.length, // 12
  pro_open_preview: OPEN_PRO_PREVIEW_SLUGS.length, // 107
  pro_flagship: OPEN_PRO_PREVIEW_SLUGS.length, // backwards-compatible alias
  commercial_source_auth_required: true,
};

/**
 * Computes dynamic open-preview summary counts from a live catalog work list,
 * falling back cleanly to OPEN_PREVIEW_COUNTS when no list is provided.
 */
export function computeOpenPreviewCounts(allWorks = null) {
  if (!Array.isArray(allWorks) || allWorks.length === 0) {
    return { ...OPEN_PREVIEW_COUNTS };
  }
  const openItems = allWorks.filter((w) => w && w.preview_available !== false && isOpenLivePreview(w.slug));
  const freeCount = openItems.filter((w) => w.tier === "free" || FREE_MIT_WORK_SET.has(String(w.slug || "").toLowerCase())).length;
  const proCount = Math.max(0, openItems.length - freeCount);
  return {
    policy: OPEN_PREVIEW_POLICY,
    total: openItems.length,
    free_mit: freeCount,
    pro_open_preview: proCount,
    pro_flagship: proCount,
    commercial_source_auth_required: true,
  };
}

/**
 * Returns true for any valid public 3D work slug unless explicitly disabled via
 * `options.previewAvailable === false`.
 */
export function isOpenLivePreview(slug, options = {}) {
  if (options?.previewAvailable === false) return false;
  const cleanSlug = String(slug || "").trim().toLowerCase();
  if (!cleanSlug || !VALID_PREVIEW_SLUG_RE.test(cleanSlug)) return false;
  return true;
}

/**
 * Computes accurate v2.5.0 live preview URLs for any public 3D work:
 * - All public 3D works (12 Free MIT + 107+ Pro) expose fullscreen `/preview/<slug>/`
 *   AND clean share `/preview/<slug>/?clean=1`, while commercial `/_pkg/pro/*` source
 *   packages remain strictly entitlement-protected.
 * - If `options.previewAvailable === false` or the slug is invalid, falls back to
 *   the detail page `/works/<slug>/` with `clean_preview_url: null`.
 */
export function getOpenPreviewInfo(
  slug,
  origin = "https://motion3d.dev",
  withUtm = (u) => u,
  campaign = "browse",
  options = {}
) {
  const cleanSlug = String(slug || "").trim().toLowerCase();
  const validSlug = Boolean(cleanSlug) && VALID_PREVIEW_SLUG_RE.test(cleanSlug);
  const baseOrigin = String(origin || "https://motion3d.dev").replace(/\/+$/, "");
  const isFree = options?.tier === "free" || (validSlug && FREE_MIT_WORK_SET.has(cleanSlug));
  const isOpen = isOpenLivePreview(cleanSlug, options);

  if (isOpen) {
    const rawLive = `${baseOrigin}/preview/${cleanSlug}/`;
    const rawClean = `${baseOrigin}/preview/${cleanSlug}/?clean=1`;
    return {
      has_open_live_preview: true,
      watermark_free: true,
      preview_access: isFree ? "free-mit" : "pro-open-preview",
      commercial_source_protected: !isFree,
      live_preview_url: withUtm(rawLive, campaign),
      clean_preview_url: rawClean,
    };
  }

  return {
    has_open_live_preview: false,
    watermark_free: false,
    preview_access: "detail-page-only",
    commercial_source_protected: !isFree,
    live_preview_url: validSlug ? withUtm(`${baseOrigin}/works/${cleanSlug}/`, campaign) : `${baseOrigin}/works/`,
    clean_preview_url: null,
  };
}
